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
import { alerts, settings, type Db } from "@snapremote/db";
import { and, desc, eq, ne, sql, type SQL } from "drizzle-orm";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ALERT_THRESHOLDS_KEY, evaluateAlerts, loadThresholds } from "../alerts/engine.js";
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
const beforeOf = async ({ db, input }: { db: DbExec; input: { id: string } }) => {
  const [r] = await c(db).select().from(alerts).where(eq(alerts.id, input.id)).limit(1);
  return r ? { status: r.status, snoozedUntil: iso(r.snoozedUntil) } : null;
};
const sameStatus = (before: unknown, out: { status: string }) => (before as { status?: string } | null)?.status === out.status;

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
      return { alerts: rows.map(toAlertDto), counts: { info: n("info"), warn: n("warn"), critical: n("critical") } };
    },
  }),

  implement(ackAlertRoute, {
    tags: ["alerts"],
    handler: async ({ db, input, principal }) => {
      const r = await load(db, input.id);
      if (r.status === "resolved") throw new ApiError(409, "alert_resolved", "Alert is already resolved");
      if (r.status === "acknowledged") return toAlertDto(r);
      const [u] = await c(db).update(alerts).set({ status: "acknowledged", ackedBy: staffId(principal), ackedAt: new Date(), snoozedUntil: null, updatedAt: new Date() }).where(eq(alerts.id, r.id)).returning();
      return toAlertDto(u!);
    },
    audit: { action: "alert.ack", entityType: "alert", entityId: (i) => i.id, before: beforeOf, skip: sameStatus },
  }),

  implement(snoozeAlertRoute, {
    tags: ["alerts"],
    handler: async ({ db, input }) => {
      const r = await load(db, input.id);
      if (r.status === "resolved") throw new ApiError(409, "alert_resolved", "Alert is already resolved");
      const until = new Date(Date.now() + input.minutes * 60_000);
      const [u] = await c(db).update(alerts).set({ status: "snoozed", snoozedUntil: until, updatedAt: new Date() }).where(eq(alerts.id, r.id)).returning();
      return toAlertDto(u!);
    },
    audit: { action: "alert.snooze", entityType: "alert", entityId: (i) => i.id, before: beforeOf, after: (o, i) => ({ status: o.status, minutes: i.minutes, snoozedUntil: o.snoozedUntil }) },
  }),

  implement(resolveAlertRoute, {
    tags: ["alerts"],
    handler: async ({ db, input, principal }) => {
      const r = await load(db, input.id);
      if (r.status === "resolved") return toAlertDto(r);
      const now = new Date();
      const [u] = await c(db)
        .update(alerts)
        .set({ status: "resolved", resolution: "manual", resolutionNote: input.note ?? null, resolvedBy: staffId(principal), resolvedAt: now, snoozedUntil: null, updatedAt: now })
        .where(eq(alerts.id, r.id))
        .returning();
      return toAlertDto(u!);
    },
    audit: { action: "alert.resolve", entityType: "alert", entityId: (i) => i.id, before: beforeOf, skip: sameStatus, after: (o) => ({ status: o.status, resolution: o.resolution, note: o.resolutionNote }) },
  }),

  implement(evaluateAlertsRoute, {
    tags: ["alerts"],
    // Opens its own transaction (advisory lock); the audit row is written once it returns.
    handler: async ({ db, principal }) => {
      const out = await evaluateAlerts(c(db));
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
