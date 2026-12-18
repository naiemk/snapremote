import {
  DEFAULT_ALERT_THRESHOLDS,
  ackAlertRoute,
  alertThresholdsSchema,
  evaluateAlertsRoute,
  getAlertThresholdsRoute,
  listAlertsRoute,
  resolveAlertRoute,
  setAlertThresholdsRoute,
  snoozeAlertRoute,
  type Alert,
} from "@snapremote/schemas";
import { alerts, auditLog, settings, type Db } from "@snapremote/db";
import { and, desc, eq, ne, sql, type SQL } from "drizzle-orm";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ALERT_THRESHOLDS_KEY, evaluateAlerts, loadEngineStatus, loadThresholds } from "../alerts/engine.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";

const c = (db: DbExec) => db as unknown as Db;
type Row = typeof alerts.$inferSelect;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
/** Token principals are not users: their ids would break the users FK, so they act as null (the audit row names the token). */
const staffId = (p: Principal | null) => (p && p.type === "staff" ? p.id : null);

export const toAlertDto = (r: Row): Alert => ({
  id: r.id,
  rule: r.rule as Alert["rule"],
  severity: r.severity as Alert["severity"],
  dedupKey: r.dedupKey,
  entityType: r.entityType,
  entityId: r.entityId,
  title: r.title,
  detail: (r.detail as Record<string, unknown>) ?? {},
  status: r.status as Alert["status"],
  snoozedUntil: iso(r.snoozedUntil),
  ackedAt: iso(r.ackedAt),
  resolution: r.resolution as Alert["resolution"],
  resolutionNote: r.resolutionNote,
  resolvedAt: iso(r.resolvedAt),
  occurrences: r.occurrences,
  firstSeenAt: r.firstSeenAt.toISOString(),
  lastSeenAt: r.lastSeenAt.toISOString(),
});

async function load(db: DbExec, id: string): Promise<Row> {
  const [r] = await c(db).select().from(alerts).where(eq(alerts.id, id)).for("update").limit(1);
  if (!r) throw new ApiError(404, "not_found", "Alert not found");
  return r;
}
/** True when this Idempotency-Key already produced an audit row for the alert: the retry returns the current state and changes nothing. */
async function isReplay(db: DbExec, id: string, action: string, key: string): Promise<boolean> {
  const [r] = await c(db)
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.entityType, "alert"), eq(auditLog.entityId, id), eq(auditLog.action, action), sql`${auditLog.after}->>'idempotencyKey' = ${key}`))
    .limit(1);
  return Boolean(r);
}
/** Reads the audit `before` under the row lock, so concurrent actions see each other's result. */
const beforeOf = (action: string) => async ({ db, input }: { db: DbExec; input: { id: string; idempotencyKey: string } }) => {
  const [r] = await c(db).select().from(alerts).where(eq(alerts.id, input.id)).for("update").limit(1);
  if (!r) return null;
  return { status: r.status, snoozedUntil: iso(r.snoozedUntil), replay: await isReplay(db, r.id, action, input.idempotencyKey) };
};
const noChange = (before: unknown, out: { status: string }) => {
  const b = before as { status?: string; replay?: boolean } | null;
  return Boolean(b?.replay) || b?.status === out.status;
};
const isReplayBefore = (before: unknown) => Boolean((before as { replay?: boolean } | null)?.replay);

export const alertRoutes: RouteImpl[] = [
  implement(listAlertsRoute, {
    tags: ["alerts"],
    handler: async ({ db, input }) => {
      const conds: SQL[] = [input.status ? eq(alerts.status, input.status) : ne(alerts.status, "resolved")];
      if (input.severity) conds.push(eq(alerts.severity, input.severity));
      if (input.rule) conds.push(eq(alerts.rule, input.rule));
      const rows = await c(db)
        .select()
        .from(alerts)
        .where(and(...conds))
        .orderBy(sql`case ${alerts.severity} when 'critical' then 0 when 'warn' then 1 else 2 end`, desc(alerts.lastSeenAt))
        .limit(input.limit)
        .offset(input.offset);
      const cnt = await c(db).select({ s: alerts.severity, n: sql<number>`count(*)::int` }).from(alerts).where(ne(alerts.status, "resolved")).groupBy(alerts.severity);
      const n = (s: string) => cnt.find((x) => x.s === s)?.n ?? 0;
      return { alerts: rows.map(toAlertDto), counts: { info: n("info"), warn: n("warn"), critical: n("critical") }, engine: await loadEngineStatus(c(db)) };
    },
  }),

  implement(ackAlertRoute, {
    tags: ["alerts"],
    handler: async ({ db, input, principal }) => {
      const r = await load(db, input.id);
      if (await isReplay(db, r.id, "alert.ack", input.idempotencyKey)) return toAlertDto(r);
      if (r.status === "resolved") throw new ApiError(409, "alert_resolved", "Alert is already resolved");
      if (r.status === "acknowledged") return toAlertDto(r);
      const [u] = await c(db).update(alerts).set({ status: "acknowledged", ackedBy: staffId(principal), ackedAt: new Date(), snoozedUntil: null, updatedAt: new Date() }).where(eq(alerts.id, r.id)).returning();
      return toAlertDto(u!);
    },
    audit: { action: "alert.ack", entityType: "alert", entityId: (i) => i.id, before: beforeOf("alert.ack"), skip: noChange, after: (o, i) => ({ status: o.status, idempotencyKey: i.idempotencyKey }) },
  }),

  implement(snoozeAlertRoute, {
    tags: ["alerts"],
    handler: async ({ db, input, principal }) => {
      const r = await load(db, input.id);
      if (await isReplay(db, r.id, "alert.snooze", input.idempotencyKey)) return toAlertDto(r);
      if (r.status === "resolved") throw new ApiError(409, "alert_resolved", "Alert is already resolved");
      // Silencing a critical alert is a human decision: an API token (or an agent holding one) cannot do it.
      if (r.severity === "critical" && (!principal || principal.type === "token")) throw new ApiError(403, "human_required", "Snoozing a critical alert requires a signed-in staff member");
      // The ack is kept: when the snooze lapses the alert returns to acknowledged, not open.
      const until = new Date(Date.now() + input.minutes * 60_000);
      const [u] = await c(db).update(alerts).set({ status: "snoozed", snoozedUntil: until, updatedAt: new Date() }).where(eq(alerts.id, r.id)).returning();
      return toAlertDto(u!);
    },
    audit: { action: "alert.snooze", entityType: "alert", entityId: (i) => i.id, before: beforeOf("alert.snooze"), skip: isReplayBefore, after: (o, i) => ({ status: o.status, minutes: i.minutes, snoozedUntil: o.snoozedUntil, idempotencyKey: i.idempotencyKey }) },
  }),

  implement(resolveAlertRoute, {
    tags: ["alerts"],
    handler: async ({ db, input, principal }) => {
      const r = await load(db, input.id);
      if (r.status === "resolved") return toAlertDto(r);
      if (input.resolution === "wont_fix" && r.severity === "critical" && (!principal || principal.type === "token")) throw new ApiError(403, "human_required", "Dismissing a critical alert requires a signed-in staff member");
      const now = new Date();
      const resolution = input.resolution === "wont_fix" ? "wont_fix" : "manual";
      const [u] = await c(db)
        .update(alerts)
        .set({ status: "resolved", resolution, resolutionNote: input.note ?? null, resolvedBy: staffId(principal), resolvedAt: now, snoozedUntil: null, updatedAt: now })
        .where(eq(alerts.id, r.id))
        .returning();
      return toAlertDto(u!);
    },
    audit: { action: "alert.resolve", entityType: "alert", entityId: (i) => i.id, before: beforeOf("alert.resolve"), skip: noChange, after: (o, i) => ({ status: o.status, resolution: o.resolution, note: o.resolutionNote, idempotencyKey: i.idempotencyKey }) },
  }),

  implement(evaluateAlertsRoute, {
    tags: ["alerts"],
    // Opens its own transaction (advisory lock); the audit row is written once it returns.
    handler: async ({ db, principal }) => {
      const out = await evaluateAlerts(c(db), { force: true });
      await recordAudit(db, { actor: principal, action: "alert.evaluate", entityType: "alert", after: out });
      return out;
    },
    audit: { manual: true, action: "alert.evaluate", entityType: "alert", entityId: () => null },
  }),

  implement(getAlertThresholdsRoute, {
    tags: ["alerts"],
    handler: async ({ db }) => ({ thresholds: await loadThresholds(c(db)), defaults: DEFAULT_ALERT_THRESHOLDS }),
  }),

  implement(setAlertThresholdsRoute, {
    tags: ["alerts"],
    handler: async ({ db, input }) => {
      const patch: Record<string, number | string | undefined> = { ...input };
      delete patch.idempotencyKey;
      const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      // Read-modify-write of one JSON row: lock it so concurrent edits of different keys do not lose each other.
      await c(db).execute(sql`select pg_advisory_xact_lock(hashtext(${ALERT_THRESHOLDS_KEY}))`);
      const next = alertThresholdsSchema.parse({ ...(await loadThresholds(c(db))), ...defined });
      await c(db).insert(settings).values({ key: ALERT_THRESHOLDS_KEY, value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
      return { thresholds: next };
    },
    audit: {
      action: "alert_thresholds.set",
      entityType: "alert_thresholds",
      entityId: () => ALERT_THRESHOLDS_KEY,
      before: async ({ db }) => loadThresholds(c(db)),
      after: (o) => o.thresholds,
    },
  }),
];
