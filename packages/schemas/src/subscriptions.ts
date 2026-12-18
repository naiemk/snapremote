import { z } from "zod";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const page = { limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) };
/** Sent as the Idempotency-Key header over REST. */
const idempotencyKey = z.string().min(8).max(128);

export const SUBSCRIPTION_CADENCES = ["weekly", "biweekly", "monthly"] as const;
export const subscriptionCadenceSchema = z.enum(SUBSCRIPTION_CADENCES);
export const SUBSCRIPTION_STATUSES = ["active", "paused", "cancelled"] as const;
export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES);
export const SUBSCRIPTION_CYCLE_STATUSES = ["pending", "processing", "ordered", "skipped", "failed", "blocked"] as const;
export const subscriptionCycleStatusSchema = z.enum(SUBSCRIPTION_CYCLE_STATUSES);

/** Each cycle's order is created this many hours before delivery (the story says "charge at T-72h"). */
export const SUBSCRIPTION_LEAD_DAYS = 3;

// ---- calendar arithmetic on YYYY-MM-DD (UTC, no timezone drift); shared by the API job and the shop ------------------
const parseYmd = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
};
const fmtYmd = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => {
  const d = parseYmd(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmtYmd(d);
};
/** Same day next month, clamped to the end of a shorter month (Jan 31 -> Feb 28/29). */
export const addMonth = (s: string) => {
  const d = parseYmd(s);
  const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return fmtYmd(t);
};
export const nextDateFor = (cadence: (typeof SUBSCRIPTION_CADENCES)[number], from: string) =>
  cadence === "weekly" ? addDays(from, 7) : cadence === "biweekly" ? addDays(from, 14) : addMonth(from);

export const SUBSCRIPTION_PAUSED_BY = ["buyer", "ops", "system"] as const;

const itemInput = z.object({ variantId: uuid, qty: z.number().int().min(1).max(99) });
const itemsInput = z.array(itemInput).min(1).max(50);

export const subscriptionCycleSchema = z.object({
  cycleDate: ymd,
  status: subscriptionCycleStatusSchema,
  orderId: uuid.nullable(),
  paymentState: z.enum(["captured", "awaiting_payment"]).nullable(),
  errorCode: z.string().nullable(),
});
export type SubscriptionCycle = z.infer<typeof subscriptionCycleSchema>;

export const subscriptionSchema = z.object({
  id: uuid,
  status: subscriptionStatusSchema,
  cadence: subscriptionCadenceSchema,
  nextDate: ymd,
  recipientId: uuid,
  recipientName: z.string(),
  addressId: uuid,
  windowId: uuid.nullable(),
  countryCode: z.string(),
  giftMessage: z.string().nullable(),
  substitutionRule: z.enum(["best_match", "contact_me", "refund"]),
  /** Who paused it and why; a buyer cannot resume an ops or system pause. */
  pausedBy: z.enum(SUBSCRIPTION_PAUSED_BY).nullable(),
  pauseReason: z.string().nullable(),
  items: z.array(z.object({ variantId: uuid, sku: z.string(), name: z.string(), qty: z.number().int() })),
  cycles: z.array(subscriptionCycleSchema),
  createdAt: iso,
});
export type SubscriptionDto = z.infer<typeof subscriptionSchema>;

export const opsSubscriptionSchema = subscriptionSchema.extend({ userId: uuid, userEmail: z.string() });
export type OpsSubscriptionDto = z.infer<typeof opsSubscriptionSchema>;

// ---- buyer routes -----------------------------------------------------------------------------------------
export const createSubscriptionRoute = defineRoute({
  name: "create_subscription",
  method: "POST",
  path: "/v1/subscriptions",
  input: z.object({
    recipientId: uuid,
    addressId: uuid,
    windowId: uuid.optional(),
    cadence: subscriptionCadenceSchema,
    /** Date of the first delivery; later ones follow the cadence. */
    firstDeliveryDate: ymd,
    items: itemsInput,
    giftMessage: z.string().max(500).optional(),
    substitutionRule: z.enum(["best_match", "contact_me", "refund"]).default("best_match"),
    idempotencyKey,
  }),
  output: z.object({ subscription: subscriptionSchema, replayed: z.boolean() }),
  scope: "self",
});
export const listSubscriptionsRoute = defineRoute({
  name: "list_subscriptions",
  method: "GET",
  path: "/v1/subscriptions",
  input: z.object({ ...page }),
  output: z.object({ subscriptions: z.array(subscriptionSchema) }),
  scope: "self",
});
export const getSubscriptionRoute = defineRoute({ name: "get_subscription", method: "GET", path: "/v1/subscriptions/:id", input: z.object({ id: uuid }), output: subscriptionSchema, scope: "self" });
export const updateSubscriptionRoute = defineRoute({
  name: "update_subscription",
  method: "PATCH",
  path: "/v1/subscriptions/:id",
  input: z.object({
    id: uuid,
    items: itemsInput.optional(),
    cadence: subscriptionCadenceSchema.optional(),
    windowId: uuid.nullable().optional(),
    giftMessage: z.string().max(500).nullable().optional(),
  }),
  output: subscriptionSchema,
  scope: "self",
});
export const skipSubscriptionCycleRoute = defineRoute({
  name: "skip_next_subscription_cycle",
  method: "POST",
  path: "/v1/subscriptions/:id/skip",
  input: z.object({ id: uuid, idempotencyKey }),
  output: z.object({ subscription: subscriptionSchema, replayed: z.boolean() }),
  scope: "self",
});
const lifecycleInput = z.object({ id: uuid, idempotencyKey: idempotencyKey.optional() });
export const pauseSubscriptionRoute = defineRoute({ name: "pause_subscription", method: "POST", path: "/v1/subscriptions/:id/pause", input: lifecycleInput, output: subscriptionSchema, scope: "self" });
export const resumeSubscriptionRoute = defineRoute({ name: "resume_subscription", method: "POST", path: "/v1/subscriptions/:id/resume", input: lifecycleInput, output: subscriptionSchema, scope: "self" });
export const cancelSubscriptionRoute = defineRoute({ name: "cancel_subscription", method: "POST", path: "/v1/subscriptions/:id/cancel", input: lifecycleInput, output: subscriptionSchema, scope: "self" });

// ---- ops / admin routes -----------------------------------------------------------------------------------
export const listOpsSubscriptionsRoute = defineRoute({
  name: "list_ops_subscriptions",
  method: "GET",
  path: "/v1/ops/subscriptions",
  input: z.object({ status: subscriptionStatusSchema.optional(), userId: uuid.optional(), ...page }),
  output: z.object({ subscriptions: z.array(opsSubscriptionSchema) }),
  scope: "orders:read",
});
export const getOpsSubscriptionRoute = defineRoute({ name: "get_ops_subscription", method: "GET", path: "/v1/ops/subscriptions/:id", input: z.object({ id: uuid }), output: opsSubscriptionSchema, scope: "orders:read" });
export const opsPauseSubscriptionRoute = defineRoute({
  name: "ops_pause_subscription",
  method: "POST",
  path: "/v1/ops/subscriptions/:id/pause",
  input: z.object({ id: uuid, reason: z.string().min(3).max(500), idempotencyKey: idempotencyKey.optional() }),
  output: opsSubscriptionSchema,
  scope: "orders:write",
});
export const opsResumeSubscriptionRoute = defineRoute({
  name: "ops_resume_subscription",
  method: "POST",
  path: "/v1/ops/subscriptions/:id/resume",
  input: z.object({ id: uuid, idempotencyKey: idempotencyKey.optional() }),
  output: opsSubscriptionSchema,
  scope: "orders:write",
});
