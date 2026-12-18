import { z } from "zod";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const ALERT_RULES = ["order_stuck", "refund_stuck", "care_refund_failed", "payment_orphan", "trial_balance", "care_open_too_long"] as const;
export const alertRuleSchema = z.enum(ALERT_RULES);
export type AlertRule = z.infer<typeof alertRuleSchema>;
export const ALERT_SEVERITIES = ["info", "warn", "critical"] as const;
export const alertSeveritySchema = z.enum(ALERT_SEVERITIES);
export const ALERT_STATUSES = ["open", "acknowledged", "snoozed", "resolved"] as const;
export const alertStatusSchema = z.enum(ALERT_STATUSES);

/** Admin-tunable thresholds. Stored under the `alerts.thresholds` setting; missing keys fall back to these defaults. */
export const alertThresholdsSchema = z.object({
  /** A delivery that is not finished this long after its window closed. */
  orderStuckMinutes: z.number().int().min(1).max(10_080),
  /** A refund still pending (or failed with no retry) this long after its last update. */
  refundStuckMinutes: z.number().int().min(1).max(10_080),
  /** A captured payment whose order cannot take it, still unrefunded this long after capture. */
  orphanPaymentMinutes: z.number().int().min(1).max(10_080),
  /** A care issue not resolved this many hours after it was opened. */
  careOpenHours: z.number().int().min(1).max(2_160),
  /** Trial balance difference (minor units, per currency) tolerated before alerting. */
  trialBalanceToleranceMinor: z.number().int().min(0).max(1_000_000),
});
export type AlertThresholds = z.infer<typeof alertThresholdsSchema>;
export const DEFAULT_ALERT_THRESHOLDS: AlertThresholds = {
  orderStuckMinutes: 60,
  refundStuckMinutes: 30,
  orphanPaymentMinutes: 15,
  careOpenHours: 24,
  trialBalanceToleranceMinor: 0,
};

export const alertSchema = z.object({
  id: uuid,
  rule: alertRuleSchema,
  severity: alertSeveritySchema,
  dedupKey: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  title: z.string(),
  detail: z.record(z.string(), z.unknown()),
  status: alertStatusSchema,
  snoozedUntil: iso.nullable(),
  ackedAt: iso.nullable(),
  resolution: z.enum(["manual", "auto"]).nullable(),
  resolutionNote: z.string().nullable(),
  resolvedAt: iso.nullable(),
  occurrences: z.number().int(),
  firstSeenAt: iso,
  lastSeenAt: iso,
});
export type Alert = z.infer<typeof alertSchema>;

export const listAlertsRoute = defineRoute({
  name: "list_alerts",
  method: "GET",
  path: "/v1/ops/alerts",
  input: z.object({
    /** Omit for everything that is not resolved. */
    status: alertStatusSchema.optional(),
    severity: alertSeveritySchema.optional(),
    rule: alertRuleSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({
    alerts: z.array(alertSchema),
    /** Counts of unresolved alerts by severity. */
    counts: z.object({ info: z.number().int(), warn: z.number().int(), critical: z.number().int() }),
  }),
  scope: "alerts:read",
});

const idParam = { id: uuid, idempotencyKey };
export const ackAlertRoute = defineRoute({ name: "ack_alert", method: "POST", path: "/v1/ops/alerts/:id/ack", input: z.object(idParam), output: alertSchema, scope: "alerts:write" });
export const snoozeAlertRoute = defineRoute({
  name: "snooze_alert",
  method: "POST",
  path: "/v1/ops/alerts/:id/snooze",
  input: z.object({ ...idParam, minutes: z.number().int().min(5).max(10_080) }),
  output: alertSchema,
  scope: "alerts:write",
});
export const resolveAlertRoute = defineRoute({
  name: "resolve_alert",
  method: "POST",
  path: "/v1/ops/alerts/:id/resolve",
  input: z.object({ ...idParam, note: z.string().max(1000).optional() }),
  output: alertSchema,
  scope: "alerts:write",
});
export const evaluateAlertsRoute = defineRoute({
  name: "evaluate_alerts",
  method: "POST",
  path: "/v1/ops/alerts/evaluate",
  input: z.object({ idempotencyKey }),
  output: z.object({
    created: z.number().int(),
    updated: z.number().int(),
    autoResolved: z.number().int(),
    reopened: z.number().int(),
  }),
  scope: "alerts:write",
});

export const getAlertThresholdsRoute = defineRoute({
  name: "get_alert_thresholds",
  method: "GET",
  path: "/v1/admin/alerts/thresholds",
  input: z.object({}),
  output: z.object({ thresholds: alertThresholdsSchema, defaults: alertThresholdsSchema }),
  scope: "alerts:read",
});
export const setAlertThresholdsRoute = defineRoute({
  name: "set_alert_thresholds",
  method: "POST",
  path: "/v1/admin/alerts/thresholds",
  input: alertThresholdsSchema.partial().extend({ idempotencyKey }),
  output: z.object({ thresholds: alertThresholdsSchema }),
  scope: "alerts:admin",
});
