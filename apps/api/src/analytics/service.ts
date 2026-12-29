import { createHmac, createHash, randomUUID } from "node:crypto";
import { analyticsEvents, type Db } from "@snapremote/db";
import { safePath, scrubLabel, type AnalyticsEventIn } from "@snapremote/schemas";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { ApiError } from "../errors.js";
import { consumeWindow } from "../rate-limit.js";
import type { ClientInfo } from "../registry.js";

/*
 * First-party, cookieless analytics. Privacy design:
 *  - No cookie, no localStorage id. The IP and user agent are only ever inputs to a hash; neither is stored.
 *  - visitor_hash = sha256(daily salt | ip | ua | host). The salt is HMAC(auth secret, "analytics-salt:" + UTC date), so it
 *    changes every UTC day and yesterday's hash cannot be linked to today's.
 *  - session_id is derived on the server: the same visitor_hash with a gap under 30 minutes continues the session, else a
 *    fresh random id starts one (no client-side id at all, so no browser storage is touched).
 *  - Labels are scrubbed of emails, phone numbers and digit runs of 6+; input values are never recorded.
 *  - Rows older than 180 days are deleted by the daily `analytics-retention` job.
 */
export const SESSION_GAP_MS = 30 * 60_000;
export const RETENTION_DAYS = 180;
const RATE_MAX = 60;
const RATE_WINDOW_MS = 60_000;

let secret = "dev-analytics-secret";
export function configureAnalytics(authSecret: string): void {
  secret = authSecret;
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);
function saltFor(day: string): string {
  return createHmac("sha256", secret).update(`analytics-salt:${day}`).digest("hex");
}

export function visitorHashOf(client: Pick<ClientInfo, "ip" | "userAgent" | "host">, now = new Date()): string {
  return createHash("sha256").update(`${saltFor(utcDay(now))}|${client.ip}|${client.userAgent ?? ""}|${client.host ?? ""}`).digest("hex").slice(0, 32);
}

const BOT_RE = /bot|crawl|spider|slurp|headless|phantom|lighthouse|pingdom|uptime|monitor|curl|wget|python-requests|httpclient|axios|node-fetch|go-http|java\/|scrapy|preview|facebookexternalhit|embedly|prerender/i;
export const isBot = (ua: string | null): boolean => !ua || BOT_RE.test(ua);

export function deviceOf(ua: string, vw?: number): "mobile" | "tablet" | "desktop" {
  if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) return "tablet";
  if (/mobi|iphone|ipod|android/i.test(ua)) return "mobile";
  if (vw && vw < 600 && /mobile/i.test(ua)) return "mobile";
  return "desktop";
}

const hostOf = (ref: string | undefined): string | null => {
  if (!ref) return null;
  try {
    return new URL(ref).hostname.slice(0, 100) || null;
  } catch {
    return null;
  }
};

const FIELD_TAGS = new Set(["input", "textarea", "select"]);
const cleanToken = (s: string | undefined, max: number): string | undefined => {
  const v = s?.replace(/[^a-zA-Z0-9_.:\- ]/g, "").slice(0, max);
  return v || undefined;
};

type Row = typeof analyticsEvents.$inferInsert;

function sanitizeProps(p: Record<string, string | number | boolean> | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(p ?? {})) {
    if (!/^[a-zA-Z0-9_.-]{1,32}$/.test(k)) continue;
    if (typeof v === "string") {
      const s = scrubLabel(v);
      if (s) out[k] = s.slice(0, 100);
    } else out[k] = v;
  }
  return out;
}

function toRow(e: AnalyticsEventIn, base: { visitorHash: string; sessionId: string; userId: string | null; device: "mobile" | "tablet" | "desktop" }): Row {
  const el = e.type === "click" ? e.element : undefined;
  const isField = el?.tag ? FIELD_TAGS.has(el.tag.toLowerCase()) : false;
  const element = el
    ? {
        ...(el.label && !isField ? { label: scrubLabel(el.label) } : {}),
        ...(cleanToken(el.tag, 16) ? { tag: cleanToken(el.tag, 16)!.toLowerCase() } : {}),
        ...(cleanToken(el.track, 64) ? { track: cleanToken(el.track, 64) } : {}),
        ...(el.href ? { href: safePath(el.href) } : {}),
      }
    : null;
  return {
    ...base,
    type: e.type,
    name: e.type === "event" ? (e.name ?? null) : null,
    path: safePath(e.path),
    country: e.country ?? null,
    locale: e.locale ?? null,
    referrerHost: hostOf(e.referrer),
    element: element && Object.keys(element).length ? element : null,
    xPct: e.type === "click" ? (e.xPct ?? null) : null,
    yPct: e.type === "click" ? (e.yPct ?? null) : null,
    docH: e.docH ?? null,
    vw: e.vw ?? null,
    props: sanitizeProps(e.props),
  };
}

type Conn = Pick<Db, "select" | "insert" | "execute" | "transaction">;

/** The session this visitor is in right now (last event under 30 minutes ago), else a new one. Caller holds the visitor lock. */
async function sessionFor(tx: Pick<Db, "select">, visitorHash: string, now: Date): Promise<string> {
  const [last] = await tx
    .select({ sessionId: analyticsEvents.sessionId })
    .from(analyticsEvents)
    .where(and(eq(analyticsEvents.visitorHash, visitorHash), gt(analyticsEvents.createdAt, new Date(now.getTime() - SESSION_GAP_MS))))
    .orderBy(desc(analyticsEvents.createdAt))
    .limit(1);
  return last?.sessionId ?? randomUUID();
}

export async function ingestEvents(db: Db, client: ClientInfo, events: AnalyticsEventIn[]): Promise<{ accepted: number; dropped: number }> {
  if (isBot(client.userAgent)) return { accepted: 0, dropped: events.length };
  const now = new Date();
  const hash = visitorHashOf(client, now);
  if (!(await consumeWindow(db, `analytics:${hash}`, RATE_MAX, RATE_WINDOW_MS))) throw new ApiError(429, "rate_limited", "Too many analytics batches");
  const userId = await client.resolveUserId().catch(() => null);
  const ua = client.userAgent ?? "";
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`analytics:${hash}`}, 1))`);
    const sessionId = await sessionFor(tx, hash, now);
    await tx.insert(analyticsEvents).values(events.map((e) => toRow(e, { visitorHash: hash, sessionId, userId, device: deviceOf(ua, e.vw) })));
  });
  return { accepted: events.length, dropped: 0 };
}

/**
 * A trusted funnel event written by the server (order_placed, paid). Never throws and never aborts the caller's transaction:
 * the insert runs in a savepoint. Session: the request's own visitor session when a client is given, else this user's most
 * recent session in the last 24 hours (country, locale and device are copied from it).
 */
export async function recordServerEvent(
  conn: Conn,
  e: { name: string; userId: string | null; client?: ClientInfo; props?: Record<string, string | number | boolean> },
): Promise<void> {
  try {
    await conn.transaction(async (sp) => {
      const now = new Date();
      let visitorHash = "server";
      let sessionId: string | undefined;
      let ctx: { country: string | null; locale: string | null; device: string } | undefined;
      if (e.client && !isBot(e.client.userAgent)) {
        visitorHash = visitorHashOf(e.client, now);
        sessionId = await sessionFor(sp, visitorHash, now);
        ctx = { country: null, locale: null, device: deviceOf(e.client.userAgent ?? "") };
      }
      if (e.userId) {
        const [last] = await sp
          .select({ sessionId: analyticsEvents.sessionId, visitorHash: analyticsEvents.visitorHash, country: analyticsEvents.country, locale: analyticsEvents.locale, device: analyticsEvents.device })
          .from(analyticsEvents)
          .where(and(eq(analyticsEvents.userId, e.userId), gt(analyticsEvents.createdAt, new Date(now.getTime() - 24 * 3600_000))))
          .orderBy(desc(analyticsEvents.createdAt))
          .limit(1);
        if (last && !sessionId) {
          sessionId = last.sessionId;
          visitorHash = last.visitorHash;
          ctx = last;
        }
      }
      // Country and locale come from the latest event of the chosen session when we only know the session.
      if (sessionId && !ctx?.country) {
        const [s] = await sp
          .select({ country: analyticsEvents.country, locale: analyticsEvents.locale })
          .from(analyticsEvents)
          .where(and(eq(analyticsEvents.sessionId, sessionId), sql`${analyticsEvents.country} is not null`))
          .orderBy(desc(analyticsEvents.createdAt))
          .limit(1);
        if (s) ctx = { country: s.country, locale: s.locale, device: ctx?.device ?? "desktop" };
      }
      await sp.insert(analyticsEvents).values({
        visitorHash,
        sessionId: sessionId ?? `server:${randomUUID()}`,
        userId: e.userId,
        type: "event",
        name: e.name,
        path: "/server",
        country: ctx?.country ?? null,
        locale: ctx?.locale ?? null,
        device: (ctx?.device as "mobile" | "tablet" | "desktop" | undefined) ?? "desktop",
        props: e.props ?? {},
      });
    });
  } catch (err) {
    console.error("analytics: server event failed", e.name, err);
  }
}

/** Daily retention job: delete everything older than 180 days. Returns the number of rows removed. */
export async function pruneAnalytics(db: Db, days = RETENTION_DAYS): Promise<number> {
  const res = await db.execute(sql`delete from analytics_events where created_at < now() - make_interval(days => ${days})`);
  return res.rowCount ?? 0;
}
