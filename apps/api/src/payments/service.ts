import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { deliveries, orderEvents, orders, paymentIntents, payments, refunds, type Db } from "@snapremote/db";
import { money, type Money } from "@snapremote/money";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { captureEntry, feeEntry, refundEntry } from "../ledger/rules.js";
import type { Principal } from "../auth/principal.js";
import { RailError, type RailName, type WebhookEvent } from "./rail.js";
import type { Rails } from "./rails.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** A pool or a transaction. A transaction nests as a savepoint. */
export type Conn = Db | Tx;

export type PaymentRow = typeof payments.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;
export type IntentRow = typeof paymentIntents.$inferSelect;

const INTENT_TTL_MS = 3 * 60 * 60 * 1000;

function railError(e: unknown): never {
  if (e instanceof RailError) {
    if (e.kind === "declined") throw new ApiError(402, "payment_declined", e.message);
    if (e.kind === "transient") throw new ApiError(502, "rail_unavailable", e.message);
    throw new ApiError(502, "rail_error", e.message);
  }
  throw e;
}

// ---- intents ------------------------------------------------------------------------

export interface CreateIntentArgs {
  orderId: string;
  rail?: RailName;
  idempotencyKey?: string;
}

/** Creates (or reuses) the open payment intent for an order. Safe to call repeatedly. */
export async function createPaymentIntent(db: Conn, rails: Rails, args: CreateIntentArgs): Promise<{ intent: IntentRow; approvalUrl: string | null }> {
  const railName = args.rail ?? rails.defaultRail;
  const rail = rails.get(railName);
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, args.orderId)).for("update");
    if (!order) throw new ApiError(404, "not_found", "Order not found");
    if (order.state !== "draft" && order.state !== "awaiting_payment") throw new ApiError(409, "order_not_payable", `Order is ${order.state}`);
    if (order.totalMinor <= 0n) throw new ApiError(409, "order_not_payable", "Order total must be positive");

    const urlFor = (i: IntentRow) => (i.providerId && rail.approvalUrlFor ? rail.approvalUrlFor(i.providerId) : null);

    if (args.idempotencyKey) {
      const [byKey] = await tx.select().from(paymentIntents).where(eq(paymentIntents.idempotencyKey, args.idempotencyKey)).limit(1);
      if (byKey) {
        if (byKey.orderId !== order.id || byKey.rail !== railName || byKey.amountMinor !== order.totalMinor) {
          throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
        }
        return { intent: byKey, approvalUrl: urlFor(byKey) };
      }
    }
    const open = await tx
      .select()
      .from(paymentIntents)
      .where(and(eq(paymentIntents.orderId, order.id), eq(paymentIntents.rail, railName), eq(paymentIntents.amountMinor, order.totalMinor)))
      .orderBy(desc(paymentIntents.createdAt));
    const reusable = open.find((i) => (i.state === "created" || i.state === "pending") && (!i.expiresAt || i.expiresAt > new Date()) && i.providerId);
    if (reusable) return { intent: reusable, approvalUrl: urlFor(reusable) };

    const key = args.idempotencyKey ?? `intent:${order.id}:${randomUUID()}`;
    let res;
    try {
      res = await rail.createIntent({ amount: money(order.totalMinor, order.currency), reference: order.ref, requestId: key });
    } catch (e) {
      railError(e);
    }
    const [intent] = await tx
      .insert(paymentIntents)
      .values({
        orderId: order.id,
        rail: railName,
        state: "pending",
        amountMinor: order.totalMinor,
        currency: order.currency,
        providerId: res.providerId,
        idempotencyKey: key,
        expiresAt: new Date(Date.now() + INTENT_TTL_MS),
      })
      .returning();
    if (order.state === "draft") {
      await tx.update(orders).set({ state: "awaiting_payment", version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, order.id));
      await tx.insert(orderEvents).values({ orderId: order.id, type: "payment_intent_created", fromState: "draft", toState: "awaiting_payment", data: { intentId: intent!.id, rail: railName } });
    }
    return { intent: intent!, approvalUrl: res.approvalUrl };
  });
}

// ---- capture ------------------------------------------------------------------------

export interface CaptureOutcome {
  /** Null while the provider has not settled the capture. */
  payment: PaymentRow | null;
  pending: boolean;
  replayed: boolean;
}

/** Captures an approved intent. Idempotent: a second call (or a webhook) for the same capture changes nothing. */
export async function capturePayment(db: Db, rails: Rails, args: { intentId: string }): Promise<CaptureOutcome> {
  const [intent] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, args.intentId)).limit(1);
  if (!intent) throw new ApiError(404, "not_found", "Payment intent not found");
  const [existing] = await db.select().from(payments).where(eq(payments.intentId, intent.id)).limit(1);
  if (existing) return { payment: existing, pending: false, replayed: true };
  if (!intent.providerId) throw new ApiError(409, "intent_not_ready", "Intent has no provider id");
  if (intent.state === "failed" || intent.state === "expired") throw new ApiError(409, "intent_closed", `Intent is ${intent.state}`);

  const rail = rails.get(intent.rail);
  let res;
  try {
    res = await rail.capture({ providerId: intent.providerId, requestId: `capture:${intent.id}` });
  } catch (e) {
    railError(e);
  }
  if (res.status === "pending") return { payment: null, pending: true, replayed: false };
  return db.transaction((tx) =>
    recordCapture(tx, { rail: intent.rail, intentId: intent.id, providerPaymentId: res.providerPaymentId, amount: res.amount, fee: res.fee, raw: res.raw }),
  );
}

export interface RecordCaptureArgs {
  rail: IntentRow["rail"];
  intentId: string;
  providerPaymentId: string;
  amount: Money;
  fee: Money | null;
  raw: unknown;
}

/** The state change plus its ledger entries, in the caller's transaction. */
export async function recordCapture(tx: Tx, a: RecordCaptureArgs): Promise<CaptureOutcome> {
  const [intent] = await tx.select().from(paymentIntents).where(eq(paymentIntents.id, a.intentId)).for("update");
  if (!intent) throw new ApiError(404, "not_found", "Payment intent not found");
  const [dup] = await tx
    .select()
    .from(payments)
    .where(sql`${payments.intentId} = ${intent.id} or (${payments.rail} = ${a.rail} and ${payments.providerPaymentId} = ${a.providerPaymentId})`)
    .limit(1);
  if (dup) return { payment: dup, pending: false, replayed: true };
  if (a.amount.currency !== intent.currency) throw new ApiError(409, "currency_mismatch", "Captured currency differs from the intent");
  if (a.amount.amountMinor <= 0n) throw new ApiError(409, "invalid_amount", "Captured amount must be positive");
  if (a.fee && a.fee.currency !== a.amount.currency) throw new ApiError(409, "currency_mismatch", "Fee currency differs from the capture");

  const [payment] = await tx
    .insert(payments)
    .values({
      intentId: intent.id,
      orderId: intent.orderId,
      rail: a.rail,
      providerPaymentId: a.providerPaymentId,
      amountMinor: a.amount.amountMinor,
      currency: a.amount.currency,
      raw: JSON.parse(JSON.stringify(a.raw ?? {}, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) as object,
      capturedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  if (!payment) {
    const [again] = await tx.select().from(payments).where(and(eq(payments.rail, a.rail), eq(payments.providerPaymentId, a.providerPaymentId))).limit(1);
    return { payment: again ?? null, pending: false, replayed: true };
  }

  const cmp = a.amount.amountMinor === intent.amountMinor ? 0 : a.amount.amountMinor > intent.amountMinor ? 1 : -1;
  const intentState = cmp === 0 ? "confirmed" : cmp > 0 ? "overpaid" : "underpaid";
  await tx.update(paymentIntents).set({ state: intentState, updatedAt: new Date() }).where(eq(paymentIntents.id, intent.id));

  const [order] = await tx.select().from(orders).where(eq(orders.id, intent.orderId)).for("update");
  let toState = order!.state;
  if (cmp >= 0 && (order!.state === "draft" || order!.state === "awaiting_payment")) {
    toState = "paid";
    await tx.update(orders).set({ state: "paid", paidAt: new Date(), version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, order!.id));
  }
  await tx.insert(orderEvents).values({
    orderId: order!.id,
    type: "payment_captured",
    fromState: order!.state,
    toState,
    data: { paymentId: payment.id, intentState, amountMinor: a.amount.amountMinor.toString(), currency: a.amount.currency },
  });

  await postJournal(tx, captureEntry({ paymentId: payment.id, amount: a.amount }));
  const fee = feeEntry({ paymentId: payment.id, fee: a.fee });
  if (fee) await postJournal(tx, fee);
  return { payment, pending: false, replayed: false };
}

// ---- refunds ------------------------------------------------------------------------

export interface RefundArgs {
  paymentId: string;
  amountMinor: bigint;
  reason: string;
  deliveryId?: string | null;
  idempotencyKey: string;
  actor?: Principal | null;
}

async function refundedSoFar(tx: Tx, paymentId: string): Promise<bigint> {
  const [r] = await tx
    .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
    .from(refunds)
    .where(and(eq(refunds.paymentId, paymentId), sql`${refunds.state} <> 'failed'`));
  return BigInt(r!.s);
}

/**
 * Issues a refund. One transaction: payment row lock, cap check, rail call, state change and ledger entry.
 * A rail failure throws, so nothing (refund row, ledger rows) is left behind.
 */
export async function refundPayment(db: Conn, rails: Rails, a: RefundArgs): Promise<{ refund: RefundRow; replayed: boolean }> {
  if (a.amountMinor <= 0n) throw new ApiError(400, "invalid_amount", "Refund amount must be positive");
  return db.transaction(async (tx) => {
    // Lock first: every money change on a payment serialises here (refunds, webhooks).
    const [payment] = await tx.select().from(payments).where(eq(payments.id, a.paymentId)).for("update");
    if (!payment) throw new ApiError(404, "not_found", "Payment not found");
    const key = `${payment.id}:${a.idempotencyKey}`;
    const [prior] = await tx.select().from(refunds).where(eq(refunds.idempotencyKey, key)).limit(1);
    if (prior) {
      if (prior.amountMinor !== a.amountMinor) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with a different amount");
      return { refund: prior, replayed: true };
    }
    const already = await refundedSoFar(tx, payment.id);
    if (already + a.amountMinor > payment.amountMinor) {
      throw new ApiError(409, "refund_exceeds_payment", `Refundable amount is ${payment.amountMinor - already}`);
    }
    if (a.deliveryId) {
      const [d] = await tx.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.id, a.deliveryId), eq(deliveries.orderId, payment.orderId))).limit(1);
      if (!d) throw new ApiError(400, "invalid_delivery", "Delivery does not belong to the payment's order");
    }
    const [row] = await tx
      .insert(refunds)
      .values({
        paymentId: payment.id,
        orderId: payment.orderId,
        deliveryId: a.deliveryId ?? null,
        rail: payment.rail,
        state: "pending",
        amountMinor: a.amountMinor,
        currency: payment.currency,
        reason: a.reason,
        idempotencyKey: key,
        createdBy: a.actor?.type === "staff" ? a.actor.id : null,
      })
      .returning();
    let res;
    try {
      res = await rails.get(payment.rail).refund({
        providerPaymentId: payment.providerPaymentId,
        amount: money(a.amountMinor, payment.currency),
        requestId: key,
        reason: a.reason,
        reference: row!.id,
      });
    } catch (e) {
      railError(e);
    }
    const refund = await finalizeRefund(tx, row!, res.status === "completed" ? "succeeded" : "pending", res.providerRefundId);
    return { refund, replayed: false };
  });
}

/**
 * Moves a refund to its next state. Caller holds the payment row lock.
 * succeeded: posts the ledger entry and updates the order. Idempotent (posting key per refund).
 */
export async function finalizeRefund(tx: Tx, refund: RefundRow, to: "succeeded" | "pending" | "failed", providerRefundId: string | null): Promise<RefundRow> {
  if (refund.state === "succeeded" || (refund.state === "failed" && to !== "failed")) return refund;
  const [updated] = await tx
    .update(refunds)
    .set({ state: to, providerRefundId: providerRefundId ?? refund.providerRefundId, updatedAt: new Date() })
    .where(eq(refunds.id, refund.id))
    .returning();
  if (to !== "succeeded") return updated!;

  const [order] = await tx.select().from(orders).where(eq(orders.id, refund.orderId)).for("update");
  let afterDelivery = order!.state === "completed";
  if (refund.deliveryId) {
    const [d] = await tx.select({ state: deliveries.state }).from(deliveries).where(eq(deliveries.id, refund.deliveryId)).limit(1);
    afterDelivery = d?.state === "delivered";
  }
  await postJournal(tx, refundEntry({ refundId: refund.id, amount: money(refund.amountMinor, refund.currency), afterDelivery }));

  const [paid] = await tx.select({ s: sql<string>`coalesce(sum(${payments.amountMinor}), 0)::text` }).from(payments).where(eq(payments.orderId, refund.orderId));
  const [done] = await tx
    .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
    .from(refunds)
    .where(and(eq(refunds.orderId, refund.orderId), eq(refunds.state, "succeeded")));
  const full = BigInt(done!.s) >= BigInt(paid!.s);
  const movable = ["paid", "in_progress", "completed", "partially_refunded"].includes(order!.state);
  const next = movable ? (full ? "refunded" : "partially_refunded") : order!.state;
  if (next !== order!.state) {
    await tx.update(orders).set({ state: next, version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, order!.id));
  }
  await tx.insert(orderEvents).values({
    orderId: order!.id,
    deliveryId: refund.deliveryId,
    type: "refund_succeeded",
    fromState: order!.state,
    toState: next,
    data: { refundId: refund.id, amountMinor: refund.amountMinor.toString(), afterDelivery },
  });
  return updated!;
}

// ---- webhooks -----------------------------------------------------------------------

export type WebhookResult = "captured" | "replayed" | "refund_updated" | "refund_recorded" | "ignored";

/** Applies a verified provider event. Idempotent: replays and unknown events are acknowledged without effect. */
export async function handleWebhookEvent(db: Db, rail: RailName, ev: WebhookEvent): Promise<WebhookResult> {
  if (ev.kind === "ignored") return "ignored";
  if (ev.kind === "capture_completed") {
    if (!ev.providerId) return "ignored";
    const [intent] = await db.select().from(paymentIntents).where(and(eq(paymentIntents.rail, rail), eq(paymentIntents.providerId, ev.providerId))).limit(1);
    if (!intent) return "ignored";
    const out = await db.transaction((tx) =>
      recordCapture(tx, { rail, intentId: intent.id, providerPaymentId: ev.providerPaymentId, amount: ev.amount, fee: ev.fee, raw: ev.raw }),
    );
    return out.replayed ? "replayed" : "captured";
  }
  // refund events
  return db.transaction(async (tx): Promise<WebhookResult> => {
    let refund: RefundRow | undefined;
    if (ev.reference) [refund] = await tx.select().from(refunds).where(eq(refunds.id, ev.reference)).limit(1);
    refund ??= (await tx.select().from(refunds).where(and(eq(refunds.rail, rail), eq(refunds.providerRefundId, ev.providerRefundId))).limit(1))[0];
    let payment: PaymentRow | undefined;
    if (refund) {
      [payment] = await tx.select().from(payments).where(eq(payments.id, refund.paymentId)).for("update");
    } else if (ev.providerPaymentId) {
      [payment] = await tx.select().from(payments).where(and(eq(payments.rail, rail), eq(payments.providerPaymentId, ev.providerPaymentId))).for("update");
    }
    if (!payment) return "ignored";
    if (refund) {
      // re-read under the lock
      [refund] = await tx.select().from(refunds).where(eq(refunds.id, refund.id)).limit(1);
      const before = refund!.state;
      const next = await finalizeRefund(tx, refund!, ev.kind === "refund_completed" ? "succeeded" : "failed", ev.providerRefundId);
      return next.state === before ? "replayed" : "refund_updated";
    }
    if (ev.kind === "refund_failed") return "ignored";
    // A refund made outside our system (e.g. in the PayPal dashboard): record it so the books match the provider.
    if (ev.amount.currency !== payment.currency) return "ignored";
    const already = await refundedSoFar(tx, payment.id);
    if (already + ev.amount.amountMinor > payment.amountMinor) return "ignored";
    const [row] = await tx
      .insert(refunds)
      .values({
        paymentId: payment.id,
        orderId: payment.orderId,
        rail,
        state: "pending",
        amountMinor: ev.amount.amountMinor,
        currency: payment.currency,
        reason: "Refund issued at the provider",
        providerRefundId: ev.providerRefundId,
        idempotencyKey: `webhook:${rail}:${ev.providerRefundId}`,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return "replayed";
    await finalizeRefund(tx, row, "succeeded", ev.providerRefundId);
    return "refund_recorded";
  });
}
