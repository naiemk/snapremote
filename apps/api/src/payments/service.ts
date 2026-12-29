import { assertFakeAllowed } from "./fake-gate.js";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { auditLog, deliveries, journalEntries, orderEvents, orderItems, orders, paymentIntents, payments, proposals, refunds, walletTopups, walletTransactions, type Db } from "@snapremote/db";
import { money, type Money } from "@snapremote/money";
import { recordAudit, type DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { captureEntry, feeEntry, recognitionEntry, refundEntry } from "../ledger/rules.js";
import type { FastifyBaseLogger } from "fastify";
import type { Principal } from "../auth/principal.js";
import { notifyOrderPaid } from "../notifications/order-mail.js";
import { releaseToFulfilment } from "../orders/machine.js";
import { applyDisputeEvent, assertNoBlockingDispute } from "../disputes/service.js";
import { applyWalletMove } from "../wallet/core.js";
import { creditTopup, findTopupByProviderId } from "../wallet/topup.js";
import { RailError, type RailName, type WebhookEvent } from "./rail.js";
import { applyObservation, hostedUrlOf, insertInvoice, type Observation } from "./crypto-settle.js";
import { assertLiveGate, assertNotOnHold } from "../compliance/service.js";
import { assertRailAllowed } from "./rail-settings.js";
import type { CryptoRail } from "./crypto.js";
import type { Rails } from "./rails.js";
import { recordServerEvent } from "../analytics/service.js";

type Logger = Pick<FastifyBaseLogger, "warn">;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** A pool or a transaction. A transaction nests as a savepoint. */
export type Conn = Db | Tx;

export type PaymentRow = typeof payments.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;
export type IntentRow = typeof paymentIntents.$inferSelect;

export const INTENT_TTL_MS = 3 * 60 * 60 * 1000;

const isDeadIntent = (i: IntentRow) => i.state === "expired" || i.state === "failed" || i.state === "underpaid" || ((i.state === "created" || i.state === "pending") && Boolean(i.expiresAt) && i.expiresAt! <= new Date());

function railError(e: unknown): never {
  if (e instanceof RailError) {
    if (e.kind === "declined") throw new ApiError(402, "payment_declined", e.message);
    if (e.kind === "transient") throw new ApiError(502, "rail_unavailable", e.message);
    throw new ApiError(502, "rail_error", e.message);
  }
  throw e;
}

// ---- intents ------------------------------------------------------------------------

/** What the buyer has paid and not had back: payments less refunds that were not declined. */
export async function netPaidMinor(tx: Conn, orderId: string): Promise<bigint> {
  const [p] = await tx.select({ s: sql<string>`coalesce(sum(${payments.amountMinor}), 0)::text` }).from(payments).where(eq(payments.orderId, orderId));
  const [r] = await tx.select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.orderId, orderId), ne(refunds.state, "failed")));
  return BigInt(p!.s) - BigInt(r!.s);
}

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
    assertNotOnHold(order);
    // Part of the order may already be paid from the wallet: the intent covers only what is left.
    const due = order.totalMinor - (await netPaidMinor(tx, order.id));
    if (due <= 0n) throw new ApiError(409, "order_not_payable", "Order is already fully paid");

    const dls = await tx.selectDistinct({ c: deliveries.countryCode }).from(deliveries).where(eq(deliveries.orderId, order.id));
    await assertFakeAllowed(tx, rails, railName, order.userId);
    await assertRailAllowed(tx, railName, dls.flatMap((d) => (d.c ? [d.c] : [])));
    await assertLiveGate(tx, rail);
    const urlFor = async (i: IntentRow) => (railName === "crypto" ? hostedUrlOf(tx, { intentId: i.id }) : i.providerId && rail.approvalUrlFor ? rail.approvalUrlFor(i.providerId) : null);

    if (args.idempotencyKey) {
      const [byKey] = await tx.select().from(paymentIntents).where(eq(paymentIntents.idempotencyKey, args.idempotencyKey)).limit(1);
      if (byKey) {
        if (byKey.orderId !== order.id || byKey.rail !== railName) {
          throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
        }
        // An expired or failed intent must not be handed back: fall through to a reusable one or a fresh intent (new key).
        // An intent sized for an earlier amount due (before a wallet payment) is not reused either.
        if (!isDeadIntent(byKey) && byKey.amountMinor === due) return { intent: byKey, approvalUrl: await urlFor(byKey) };
      }
    }
    const open = await tx
      .select()
      .from(paymentIntents)
      .where(and(eq(paymentIntents.orderId, order.id), eq(paymentIntents.rail, railName), eq(paymentIntents.amountMinor, due)))
      .orderBy(desc(paymentIntents.createdAt));
    const reusable = open.find((i) => (i.state === "created" || i.state === "pending") && (!i.expiresAt || i.expiresAt > new Date()) && i.providerId);
    if (reusable) return { intent: reusable, approvalUrl: await urlFor(reusable) };

    const baseTaken = args.idempotencyKey ? (await tx.select({ id: paymentIntents.id }).from(paymentIntents).where(eq(paymentIntents.idempotencyKey, args.idempotencyKey)).limit(1)).length > 0 : false;
    const key = args.idempotencyKey ? (baseTaken ? `${args.idempotencyKey}:${randomUUID().slice(0, 8)}` : args.idempotencyKey) : `intent:${order.id}:${randomUUID()}`;
    let res;
    const expiresAt = new Date(Date.now() + INTENT_TTL_MS);
    try {
      res = await rail.createIntent({ amount: money(due, order.currency), reference: order.ref, requestId: key, expiresAt });
    } catch (e) {
      railError(e);
    }
    const [intent] = await tx
      .insert(paymentIntents)
      .values({
        orderId: order.id,
        rail: railName,
        state: "pending",
        amountMinor: due,
        currency: order.currency,
        providerId: res.providerId,
        idempotencyKey: key,
        expiresAt,
      })
      .returning();
    if (res.invoice) await insertInvoice(tx, { invoice: res.invoice, amount: money(due, order.currency), userId: order.userId, intentId: intent!.id });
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
  /** The order could not take all of this payment (cancelled, expired, already paid, or overpaid): recorded for the books, the excess goes back. */
  orphan?: boolean;
  /** With `orphan`: how much to refund (the whole capture, or only what exceeds the order total). */
  orphanRefundMinor?: bigint;
  /** Set when this capture moved the order to paid: the caller emits it AFTER its transaction commits (emitPaidEvent). */
  paidEvent?: { orderId: string; userId: string | null; props: Record<string, string | number | boolean> };
}

/** Captures an approved intent. Idempotent: a second call (or a webhook) for the same capture changes nothing. */
export async function capturePayment(db: Db, rails: Rails, args: { intentId: string }): Promise<CaptureOutcome> {
  const [intent] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, args.intentId)).limit(1);
  if (!intent) throw new ApiError(404, "not_found", "Payment intent not found");
  const [existing] = await db.select().from(payments).where(eq(payments.intentId, intent.id)).limit(1);
  if (existing) return { payment: existing, pending: false, replayed: true };
  if (!intent.providerId) throw new ApiError(409, "intent_not_ready", "Intent has no provider id");
  if (intent.state === "failed" || intent.state === "expired") throw new ApiError(409, "intent_closed", `Intent is ${intent.state}`);
  const [ord] = await db.select({ state: orders.state }).from(orders).where(eq(orders.id, intent.orderId)).limit(1);
  if (!ord || (ord.state !== "draft" && ord.state !== "awaiting_payment")) throw new ApiError(409, "order_not_payable", `Order is ${ord?.state ?? "missing"}; nothing was captured`);

  const rail = rails.get(intent.rail);
  if (rails.isFake(intent.rail)) {
    const [o] = await db.select({ userId: orders.userId }).from(orders).where(eq(orders.id, intent.orderId)).limit(1);
    await assertFakeAllowed(db, rails, intent.rail, o?.userId ?? null);
  }
  await assertLiveGate(db, rail);
  let res;
  try {
    res = await rail.capture({ providerId: intent.providerId, requestId: `capture:${intent.id}` });
  } catch (e) {
    railError(e);
  }
  if (res.status === "pending") return { payment: null, pending: true, replayed: false };
  const out = await db.transaction((tx) =>
    recordCapture(tx, { rail: intent.rail, intentId: intent.id, providerPaymentId: res.providerPaymentId, amount: res.amount, fee: res.fee, raw: res.raw }),
  );
  emitPaidEvent(db, out);
  await refundOrphanCapture(db, rails, out);
  return out;
}

/** Money that arrived for an order that can no longer take it (cancelled, expired, already paid) goes straight back. */
export async function refundOrphanCapture(db: Db, rails: Rails, out: CaptureOutcome): Promise<void> {
  if (!out.orphan || !out.payment) return;
  await refundPayment(db, rails, { paymentId: out.payment.id, amountMinor: out.orphanRefundMinor ?? out.payment.amountMinor, reason: "Payment received for an order that can no longer be paid", idempotencyKey: `orphan:${out.payment.id}` });
}

/** Re-drives refunds of orphan captures whose refund call failed after the capture committed. Run from the reconcile cron. */
export async function reconcileOrphanCaptures(db: Db, rails: Rails, opts: { log?: Logger; limit?: number } = {}): Promise<{ checked: number; refunded: number; needsReview: number }> {
  const key = sql`${payments.id}::text || ':orphan:' || ${payments.id}::text`;
  const orphanRows = and(eq(auditLog.action, "payment.orphan_capture"));
  // Only captures with no refund row at all are retried: a declined (failed) refund replays as failed forever.
  const rows = await db
    .select({ p: payments, after: auditLog.after })
    .from(auditLog)
    .innerJoin(payments, sql`${payments.id}::text = ${auditLog.entityId}::text`)
    .where(and(orphanRows, sql`not exists (select 1 from refunds r where r.payment_id = ${payments.id} and r.idempotency_key = ${key})`))
    .orderBy(asc(auditLog.createdAt))
    .limit(opts.limit ?? 50);
  let refunded = 0;
  let needsReview = 0;
  for (const { p, after } of rows) {
    try {
      const only = (after as { refundMinor?: string } | null)?.refundMinor;
      await refundOrphanCapture(db, rails, { payment: p, pending: false, replayed: false, orphan: true, orphanRefundMinor: only ? BigInt(only) : undefined });
      refunded++;
    } catch (e) {
      needsReview++;
      opts.log?.warn({ paymentId: p.id, err: (e as Error).message }, "payments: orphan capture refund still failing");
    }
  }
  const [failed] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(auditLog)
    .innerJoin(payments, sql`${payments.id}::text = ${auditLog.entityId}::text`)
    .where(and(orphanRows, sql`exists (select 1 from refunds r where r.payment_id = ${payments.id} and r.idempotency_key = ${key} and r.state = 'failed')`));
  return { checked: rows.length, refunded, needsReview: needsReview + (failed?.n ?? 0) };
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
  const payable = order!.state === "draft" || order!.state === "awaiting_payment";
  // Paid once every payment on the order (wallet part plus other rails) covers the total.
  const netPaid = await netPaidMinor(tx, order!.id);
  const covered = netPaid >= order!.totalMinor;
  // What this capture adds beyond the order total (intent closed meanwhile, wallet part paid, double capture) goes back.
  const netBefore = netPaid - a.amount.amountMinor;
  const room = order!.totalMinor > netBefore ? order!.totalMinor - netBefore : 0n;
  const excess = payable ? (a.amount.amountMinor > room ? a.amount.amountMinor - room : 0n) : a.amount.amountMinor;
  if (covered && payable) {
    toState = "paid";
    await tx.update(orders).set({ state: "paid", paidAt: new Date(), version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, order!.id));
  }
  if (!covered && order!.state === "draft") {
    toState = "awaiting_payment";
    await tx.update(orders).set({ state: "awaiting_payment", version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, order!.id));
  }
  await tx.insert(orderEvents).values({
    orderId: order!.id,
    type: "payment_captured",
    fromState: order!.state,
    toState,
    data: { paymentId: payment.id, intentState, amountMinor: a.amount.amountMinor.toString(), currency: a.amount.currency },
  });

  let paidEvent: CaptureOutcome["paidEvent"];
  if (toState === "paid" && order!.state !== "paid") {
    await releaseToFulfilment(tx, order!.id);
    // A mail problem must never undo a capture: run it in a savepoint and only log a failure.
    try {
      await tx.transaction((sp) => notifyOrderPaid(sp as unknown as Tx, order!.id));
    } catch (err) {
      console.error("order paid notification failed", order!.id, err);
    }
    paidEvent = { orderId: order!.id, userId: order!.userId, props: { orderId: order!.id, rail: a.rail, currency: a.amount.currency, amountMinor: Number(a.amount.amountMinor) } };
  }
  await postJournal(tx, captureEntry({ paymentId: payment.id, amount: a.amount, rail: a.rail }));
  const fee = feeEntry({ paymentId: payment.id, fee: a.fee });
  if (fee) await postJournal(tx, fee);
  if (excess > 0n) {
    // Never silently keep it: flag it for finance and let the caller refund the excess once this transaction commits.
    await recordAudit(tx, { actor: null, action: "payment.orphan_capture", entityType: "payment", entityId: payment.id, after: { orderId: order!.id, orderState: order!.state, intentId: intent.id, amountMinor: a.amount.amountMinor.toString(), refundMinor: excess.toString() } });
    return { payment, pending: false, replayed: false, orphan: true, orphanRefundMinor: excess, paidEvent };
  }
  return { payment, pending: false, replayed: false, paidEvent };
}

/**
 * Trusted `paid` funnel event, fire-and-forget on the pool AFTER the capture transaction committed (never inside it, so
 * analytics can neither slow nor roll back a capture). Errors are swallowed and logged.
 */
export function emitPaidEvent(pool: Db, out: Pick<CaptureOutcome, "paidEvent"> | null | undefined): void {
  const ev = out?.paidEvent;
  if (!ev) return;
  // Only the root pool: a transaction client may already be committed and back with another request. Drizzle transactions have rollback().
  if ("rollback" in (pool as object)) {
    console.error("analytics: emitPaidEvent called with a transaction; paid event dropped");
    return;
  }
  try {
    void recordServerEvent(pool, { name: "paid", userId: ev.userId, props: ev.props }).catch((err) => console.error("analytics: paid event failed", err));
  } catch (err) {
    console.error("analytics: paid event failed", err);
  }
}

// ---- refunds ------------------------------------------------------------------------

export interface RefundArgs {
  paymentId: string;
  amountMinor: bigint;
  reason: string;
  deliveryId?: string | null;
  idempotencyKey: string;
  actor?: Principal | null;
  /** Marks the refund as a support credit for this care issue. */
  careIssueId?: string | null;
  /** Marks the refund as the execution of this approved proposal. */
  proposalId?: string | null;
  /** Runs inside the transaction that creates the pending refund row (the audit row is written here). Not called on replays. */
  onCreated?: (tx: Tx, refund: RefundRow) => Promise<void>;
}

async function refundedSoFar(tx: Tx, paymentId: string): Promise<bigint> {
  const [r] = await tx
    .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
    .from(refunds)
    .where(and(eq(refunds.paymentId, paymentId), sql`${refunds.state} <> 'failed'`));
  return BigInt(r!.s);
}

/**
 * The part of a wallet refund that returns as promotional credit, with the original expiry: the payment's promo share,
 * pro rata to the refund, less what earlier refunds of the same payment already restored (the last refund takes the rest).
 */
async function promoShareOfRefund(tx: Tx, refund: RefundRow): Promise<{ expiresAt: Date; amountMinor: bigint }[]> {
  const [pay] = await tx.select().from(payments).where(eq(payments.id, refund.paymentId)).limit(1);
  const walletTxId = (pay?.raw as { walletTransactionId?: string } | null)?.walletTransactionId;
  if (!pay || !walletTxId) return [];
  const [spend] = await tx.select().from(walletTransactions).where(eq(walletTransactions.id, walletTxId)).limit(1);
  const lots = spend?.promoLots ?? [];
  if (!lots.length) return [];
  const promoTotal = lots.reduce((s, l) => s + BigInt(l.amountMinor), 0n);
  const [prev] = await tx
    .select({ amount: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text`, promo: sql<string>`coalesce(sum(${walletTransactions.promoPartMinor}), 0)::text` })
    .from(refunds)
    .leftJoin(walletTransactions, eq(walletTransactions.refundId, refunds.id))
    .where(and(eq(refunds.paymentId, pay.id), eq(refunds.state, "succeeded"), ne(refunds.id, refund.id)));
  const restoredBefore = BigInt(prev!.promo);
  const last = BigInt(prev!.amount) + refund.amountMinor >= pay.amountMinor;
  let share = last ? promoTotal - restoredBefore : (refund.amountMinor * promoTotal) / pay.amountMinor;
  if (share > promoTotal - restoredBefore) share = promoTotal - restoredBefore;
  if (share <= 0n) return [];
  // Skip what earlier refunds restored, then take lots in the order they were spent.
  let skip = restoredBefore;
  const out: { expiresAt: Date; amountMinor: bigint }[] = [];
  for (const l of lots) {
    let amt = BigInt(l.amountMinor);
    const dropped = skip < amt ? skip : amt;
    skip -= dropped;
    amt -= dropped;
    const take = amt < share ? amt : share;
    if (take > 0n) out.push({ expiresAt: new Date(l.expiresAt), amountMinor: take });
    share -= take;
    if (share === 0n) break;
  }
  return out;
}

/**
 * Refunds `amountMinor` of an order across all its payments with room left, one refund per payment under the key
 * `<keyBase>:<paymentId>` (the stored key is prefixed with the payment id by refundPayment). Order: card/rail payments
 * first (oldest first), the wallet last, so money goes back to the buyer's card before it becomes wallet credit.
 * Idempotent: a payment that already has a refund under its key replays that refund's amount; only the rest is allocated.
 * A payment whose refund was declined keeps its share (it is not shifted to another payment). Returns what was refunded (not declined).
 * A payment whose refund throws (timeout: 502 refund_pending, or any error) does not stop the others: the first error is rethrown
 * after every payment was tried. `onAllocated` runs once every share has a refund row (the crash-safety marker for callers).
 */
export async function refundAcrossPayments(
  db: Db,
  rails: Rails,
  a: { orderId: string; amountMinor: bigint; keyBase: string; reason: string; deliveryId?: string | null; actor?: Principal | null; onCreated?: (tx: Tx, refund: RefundRow, paymentId: string) => Promise<void>; onAllocated?: (shortMinor: bigint) => Promise<void> },
): Promise<bigint> {
  if (a.amountMinor <= 0n) {
    await a.onAllocated?.(0n);
    return 0n;
  }
  const pays = await db.select().from(payments).where(eq(payments.orderId, a.orderId)).orderBy(asc(payments.createdAt));
  // Never paid: nothing to refund and no shortfall (a late capture is refunded by the orphan-capture path).
  if (pays.length === 0) {
    await a.onAllocated?.(0n);
    return 0n;
  }
  const ordered = [...pays.filter((p) => p.rail !== "wallet"), ...pays.filter((p) => p.rail === "wallet")];
  let remaining = a.amountMinor;
  let refunded = 0n;
  let firstError: unknown;
  const allocatedKeys: string[] = [];
  for (const p of ordered) {
    if (remaining <= 0n) break;
    const key = `${a.keyBase}:${p.id}`;
    const [own] = await db.select().from(refunds).where(eq(refunds.idempotencyKey, `${p.id}:${key}`)).limit(1);
    let ask: bigint;
    if (own) ask = own.amountMinor;
    else {
      const [other] = await db.select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.paymentId, p.id), ne(refunds.state, "failed")));
      const room = p.amountMinor - BigInt(other!.s);
      ask = remaining < room ? remaining : room;
    }
    if (ask <= 0n) continue;
    remaining -= ask;
    allocatedKeys.push(`${p.id}:${key}`);
    try {
      const out = await refundPayment(db, rails, { paymentId: p.id, amountMinor: ask, reason: a.reason, deliveryId: a.deliveryId, idempotencyKey: key, actor: a.actor, onCreated: a.onCreated ? (tx, r) => a.onCreated!(tx, r, p.id) : undefined });
      if (out.refund.state !== "failed") refunded += out.refund.amountMinor;
    } catch (e) {
      firstError ??= e;
    }
  }
  // Every share has a row. `remaining > 0` means the payments had no more room (e.g. a care refund used it): the caller flags that shortfall.
  if (a.onAllocated) {
    const [have] = allocatedKeys.length > 0 ? await db.select({ n: sql<number>`count(*)::int` }).from(refunds).where(inArray(refunds.idempotencyKey, allocatedKeys)) : [{ n: 0 }];
    if ((have?.n ?? 0) === allocatedKeys.length) await a.onAllocated(remaining > 0n ? remaining : 0n);
  }
  if (firstError !== undefined) throw firstError;
  return refunded;
}

/** Idempotency key sent to the provider: stable per (payment, client key), fixed length. */
export function refundRequestId(paymentId: string, key: string): string {
  return createHash("sha256").update(`${paymentId}:${key}`).digest("hex");
}

/**
 * Issues a refund in three steps, never holding a transaction open across the provider call:
 *  1. tx1 (payment row locked): idempotency check, cap check, insert a `pending` refund (it holds the cap), audit.
 *  2. the rail call, no transaction, with a request id derived from (payment, key) so a retry cannot pay out twice.
 *  3. tx2 (payment row locked): finalize and post the ledger entry.
 * Only a definite decline marks the refund `failed`. A timeout or any unknown error leaves it `pending`;
 * a retry with the same key, the webhook, or reconcilePendingRefunds resumes it.
 */
export async function refundPayment(db: Db, rails: Rails, a: RefundArgs): Promise<{ refund: RefundRow; replayed: boolean }> {
  if (a.amountMinor <= 0n) throw new ApiError(400, "invalid_amount", "Refund amount must be positive");
  const reason = a.reason;
  const deliveryId = a.deliveryId ?? null;
  const { refund, created } = await db.transaction(async (tx) => {
    // Lock first: every money change on a payment serialises here (refunds, webhooks).
    const [payment] = await tx.select().from(payments).where(eq(payments.id, a.paymentId)).for("update");
    if (!payment) throw new ApiError(404, "not_found", "Payment not found");
    const key = `${payment.id}:${a.idempotencyKey}`;
    const [prior] = await tx.select().from(refunds).where(eq(refunds.idempotencyKey, key)).limit(1);
    if (prior) {
      if (prior.amountMinor !== a.amountMinor || prior.deliveryId !== deliveryId || prior.reason !== reason) {
        throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
      }
      return { refund: prior, created: false };
    }
    await assertNoBlockingDispute(tx, { orderId: payment.orderId, paymentId: payment.id });
    const already = await refundedSoFar(tx, payment.id);
    if (already + a.amountMinor > payment.amountMinor) {
      throw new ApiError(409, "refund_exceeds_payment", `Refundable amount is ${payment.amountMinor - already}`);
    }
    if (deliveryId) {
      const [d] = await tx.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.id, deliveryId), eq(deliveries.orderId, payment.orderId))).limit(1);
      if (!d) throw new ApiError(400, "invalid_delivery", "Delivery does not belong to the payment's order");
    }
    const [row] = await tx
      .insert(refunds)
      .values({
        paymentId: payment.id,
        orderId: payment.orderId,
        deliveryId,
        rail: payment.rail,
        state: "pending",
        amountMinor: a.amountMinor,
        currency: payment.currency,
        reason,
        idempotencyKey: key,
        careIssueId: a.careIssueId ?? null,
        proposalId: a.proposalId ?? null,
        attemptAt: sql`now()`, // the creator holds the lease
        createdBy: a.actor?.type === "staff" ? a.actor.id : null,
      })
      .returning();
    if (a.onCreated) await a.onCreated(tx, row!);
    return { refund: row!, created: true };
  });
  if (refund.state !== "pending") return { refund, replayed: !created };
  if (!created && !(await acquireRefundLease(db, refund.id))) {
    // Another request is calling the provider for this refund right now: report it as pending, do not POST again.
    return { refund, replayed: true };
  }
  try {
    return { refund: await settleRefund(db, rails, refund), replayed: !created };
  } finally {
    await releaseRefundLease(db, refund.id);
  }
}

/** Lease for talking to the provider about one refund. Stale after a minute (crashed holder). True if we now hold it. */
async function acquireRefundLease(db: Db, refundId: string): Promise<boolean> {
  const rows = await db
    .update(refunds)
    .set({ attemptAt: sql`now()` })
    .where(and(eq(refunds.id, refundId), sql`(${refunds.attemptAt} is null or ${refunds.attemptAt} < now() - interval '1 minute')`))
    .returning({ id: refunds.id });
  return rows.length > 0;
}

async function releaseRefundLease(db: Db, refundId: string): Promise<void> {
  await db.update(refunds).set({ attemptAt: null }).where(eq(refunds.id, refundId));
}

/** The provider honours a repeated request id only for a limited window (PayPal: about 24h), so we never POST past it. */
export const REFUND_REPOST_WINDOW_MS = 24 * 60 * 60 * 1000;

async function settleWith(db: Db, refund: RefundRow, to: "succeeded" | "pending" | "failed", providerRefundId: string | null): Promise<RefundRow> {
  return db.transaction(async (tx) => {
    await tx.select({ id: payments.id }).from(payments).where(eq(payments.id, refund.paymentId)).for("update");
    const [cur] = await tx.select().from(refunds).where(eq(refunds.id, refund.id)).limit(1);
    return finalizeRefund(tx, cur!, to, providerRefundId);
  });
}

/**
 * Steps 2 and 3 of refundPayment for a pending refund. Safe to repeat:
 *  - provider id known: only read the refund's status (GET), never POST again.
 *  - no provider id, younger than 24h: re-POST with the same request id (the provider dedups it).
 *  - no provider id, older than 24h: the request id may have expired, so a POST could pay out twice. Flag for
 *    manual review and leave it pending.
 */
export async function settleRefund(db: Db, rails: Rails, refund: RefundRow, log?: Logger): Promise<RefundRow> {
  const [payment] = await db.select().from(payments).where(eq(payments.id, refund.paymentId)).limit(1);
  if (!payment) throw new ApiError(404, "not_found", "Payment not found");
  // A wallet-paid portion goes back to the wallet inside finalizeRefund: no provider to call.
  // Crypto is refunded to the wallet only (no on-chain refunds), so it settles locally too.
  if (payment.rail === "wallet" || payment.rail === "crypto") return settleWith(db, refund, "succeeded", `wallet:${refund.id}`);
  if (refund.providerRefundId) {
    let st;
    try {
      st = await rails.get(payment.rail).getRefund(refund.providerRefundId);
    } catch (e) {
      throw new ApiError(502, "refund_pending", `Refund ${refund.id} is pending (could not read its provider status): ${(e as Error).message}`);
    }
    if (st.status === "pending") return refund;
    return settleWith(db, refund, st.status === "completed" ? "succeeded" : "failed", refund.providerRefundId);
  }
  if (Date.now() - refund.createdAt.getTime() > REFUND_REPOST_WINDOW_MS) {
    log?.warn({ refundId: refund.id, paymentId: refund.paymentId }, "payments: pending refund without a provider id is too old to re-send; needs manual review");
    const [seen] = await db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.action, "refund.needs_review"), eq(auditLog.entityId, refund.id))).limit(1);
    if (!seen) {
      await recordAudit(db, { actor: null, action: "refund.needs_review", entityType: "refund", entityId: refund.id, after: { reason: "pending over 24h with no provider refund id; not re-sent", paymentId: refund.paymentId } });
    }
    return refund;
  }
  let res;
  try {
    res = await rails.get(payment.rail).refund({
      providerPaymentId: payment.providerPaymentId,
      amount: money(refund.amountMinor, refund.currency),
      requestId: refundRequestId(payment.id, refund.idempotencyKey.slice(payment.id.length + 1)),
      reason: refund.reason,
      reference: refund.id,
    });
  } catch (e) {
    if (e instanceof RailError && e.kind === "declined") {
      await db.transaction(async (tx) => {
        await tx.select({ id: payments.id }).from(payments).where(eq(payments.id, refund.paymentId)).for("update");
        const [cur] = await tx.select().from(refunds).where(eq(refunds.id, refund.id)).limit(1);
        await finalizeRefund(tx, cur!, "failed", null);
      });
      throw new ApiError(402, "refund_declined", e.message);
    }
    // Outcome unknown (timeout, 5xx, bad response): the provider may have paid. Keep the row pending.
    throw new ApiError(502, "refund_pending", `Refund ${refund.id} is pending (provider outcome unknown); retry with the same Idempotency-Key`);
  }
  return settleWith(db, refund, res.status === "completed" ? "succeeded" : "pending", res.providerRefundId);
}

/** Re-drives refunds left pending (provider timeout, crash between steps). Run from a scheduled job. */
export async function reconcilePendingRefunds(
  db: Db,
  rails: Rails,
  opts: { olderThanMs?: number; limit?: number; log?: Logger } = {},
): Promise<{ checked: number; succeeded: number; failed: number; stillPending: number; needsReview: number }> {
  const cutoff = new Date(Date.now() - (opts.olderThanMs ?? 10 * 60 * 1000));
  const stale = await db
    .select()
    .from(refunds)
    .where(
      and(
        eq(refunds.state, "pending"),
        lt(refunds.updatedAt, cutoff),
        sql`${refunds.idempotencyKey} not like 'webhook:%'`,
        // Rows flagged needs_review (no provider id, past the re-POST window) stay pending forever: leave them out
        // so they cannot fill the batch and starve newer refunds.
        sql`(${refunds.providerRefundId} is not null or ${refunds.createdAt} > now() - interval '24 hours')`,
      ),
    )
    .orderBy(refunds.createdAt)
    .limit(opts.limit ?? 50);
  const out = { checked: stale.length, succeeded: 0, failed: 0, stillPending: 0, needsReview: 0 };
  for (const r of stale) {
    try {
      if (!(await acquireRefundLease(db, r.id))) {
        out.stillPending++;
        continue;
      }
      let done: RefundRow;
      try {
        done = await settleRefund(db, rails, r, opts.log);
      } finally {
        await releaseRefundLease(db, r.id);
      }
      if (done.state === "succeeded") out.succeeded++;
      else out.stillPending++;
    } catch (e) {
      const declined = e instanceof ApiError && e.code === "refund_declined";
      if (declined) out.failed++;
      else {
        out.stillPending++;
        opts.log?.warn({ refundId: r.id, err: (e as Error).message }, "payments: refund still pending after reconcile");
      }
    }
  }
  const [nr] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(refunds)
    .where(and(eq(refunds.state, "pending"), sql`${refunds.providerRefundId} is null`, sql`${refunds.createdAt} <= now() - interval '24 hours'`, sql`${refunds.idempotencyKey} not like 'webhook:%'`));
  out.needsReview = nr?.n ?? 0;
  return out;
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
  // A refund that executes an approved proposal settles it (also when the reconciler or a webhook settles it later).
  if (updated!.proposalId && to !== "pending") {
    await tx
      .update(proposals)
      .set({ status: to === "succeeded" ? "executed" : "failed", result: { refundId: refund.id, refundState: to }, updatedAt: new Date() })
      .where(and(eq(proposals.id, updated!.proposalId), eq(proposals.status, "approved")));
  }
  if (to !== "succeeded") return updated!;

  const [order] = await tx.select().from(orders).where(eq(orders.id, refund.orderId)).for("update");
  const orphan = refund.idempotencyKey === `${refund.paymentId}:orphan:${refund.paymentId}`;
  // An orphan capture was never recognised as revenue: its refund returns deferred revenue (2010), not 4200.
  const afterDelivery = orphan ? false : await isRevenueRecognised(tx, refund.orderId, refund.deliveryId);
  await postJournal(tx, refundEntry({ refundId: refund.id, amount: money(refund.amountMinor, refund.currency), afterDelivery, rail: refund.rail }));
  if (refund.rail === "crypto") {
    const [buyer] = await tx.select({ userId: orders.userId }).from(orders).where(eq(orders.id, refund.orderId)).limit(1);
    await applyWalletMove(tx, { userId: buyer!.userId, currency: refund.currency, kind: "refund", amountMinor: refund.amountMinor, postingKey: `refund:${refund.id}:wallet`, orderId: refund.orderId, refundId: refund.id, reason: refund.reason });
  }
  if (refund.rail === "wallet") {
    const [buyer] = await tx.select({ userId: orders.userId }).from(orders).where(eq(orders.id, refund.orderId)).limit(1);
    const promoRestore = await promoShareOfRefund(tx, refund);
    await applyWalletMove(tx, { userId: buyer!.userId, currency: refund.currency, kind: "refund", amountMinor: refund.amountMinor, postingKey: `refund:${refund.id}:wallet`, orderId: refund.orderId, refundId: refund.id, reason: refund.reason, promoRestore });
  }

  const [paid] = await tx.select({ s: sql<string>`coalesce(sum(${payments.amountMinor}), 0)::text` }).from(payments).where(eq(payments.orderId, refund.orderId));
  const [done] = await tx
    .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
    .from(refunds)
    .where(and(eq(refunds.orderId, refund.orderId), eq(refunds.state, "succeeded")));
  const full = BigInt(done!.s) >= BigInt(paid!.s);
  const movable = !orphan && ["paid", "in_progress", "completed", "partially_refunded"].includes(order!.state);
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

/**
 * The refund debits 4200 (contra revenue) only once revenue was recognised for the delivery (the
 * `delivery:<id>:recognize` entry exists); before that it releases deferred revenue (2010). Without a delivery
 * it is "recognised" only when every delivery of the order is.
 */
async function isRevenueRecognised(tx: Tx, orderId: string, deliveryId: string | null): Promise<boolean> {
  const recognised = async (ids: string[]) => {
    if (!ids.length) return false;
    const rows = await tx.select({ k: journalEntries.postingKey }).from(journalEntries).where(inArray(journalEntries.postingKey, ids.map((i) => `delivery:${i}:recognize`)));
    return rows.length === ids.length;
  };
  if (deliveryId) return recognised([deliveryId]);
  const ds = await tx.select({ id: deliveries.id }).from(deliveries).where(eq(deliveries.orderId, orderId));
  return recognised(ds.map((d) => d.id));
}

/**
 * Delivered: Dr 2010 deferred revenue / Cr 4000 product revenue + 4010 delivery revenue (docs/07-finance.md).
 * The order discount is taken off product revenue, pro rata by line total; the last delivery to be recognised
 * takes the remainder so 2010 clears exactly. Idempotent (posting key delivery:<id>:recognize).
 * Called by the order state machine in the transaction that marks the delivery delivered.
 */
export async function postRevenueRecognition(tx: Tx, deliveryId: string): Promise<{ posted: boolean }> {
  const [d] = await tx.select().from(deliveries).where(eq(deliveries.id, deliveryId)).for("update");
  if (!d) throw new ApiError(404, "not_found", "Delivery not found");
  const [order] = await tx.select().from(orders).where(eq(orders.id, d.orderId)).limit(1);
  const sums = await tx
    .select({ deliveryId: orderItems.deliveryId, s: sql<string>`coalesce(sum(${orderItems.lineTotalMinor}), 0)::text` })
    .from(orderItems)
    .where(eq(orderItems.orderId, d.orderId))
    .groupBy(orderItems.deliveryId);
  const items = BigInt(sums.find((x) => x.deliveryId === d.id)?.s ?? "0");
  const orderItemsTotal = sums.reduce((a, x) => a + BigInt(x.s), 0n);
  const others = await tx.select({ id: deliveries.id, discountMinor: deliveries.discountMinor }).from(deliveries).where(and(eq(deliveries.orderId, d.orderId), ne(deliveries.id, d.id)));
  const done = others.length
    ? await tx.select({ k: journalEntries.postingKey }).from(journalEntries).where(inArray(journalEntries.postingKey, others.map((o) => `delivery:${o.id}:recognize`)))
    : [];
  const last = done.length === others.length;
  // A package discount belongs to its own delivery; only the rest of the order discount is split pro-rata by line value.
  const ownTotal = others.reduce((a, o) => a + o.discountMinor, d.discountMinor);
  let rest = order!.discountMinor - ownTotal;
  if (rest < 0n) rest = 0n;
  const shareOf = (own: bigint, oi: bigint) => {
    let dd = own + (orderItemsTotal > 0n ? (rest * oi) / orderItemsTotal : 0n);
    if (dd > oi) dd = oi;
    return dd;
  };
  let discount: bigint;
  if (last) {
    // Remainder: total discount minus what earlier deliveries took. Recomputed from item totals and the rule above
    // (what each earlier delivery used), not from their 4000 credits, which are net of pre-recognition refunds.
    let taken = 0n;
    for (const o of others) taken += shareOf(o.discountMinor, BigInt(sums.find((x) => x.deliveryId === o.id)?.s ?? "0"));
    discount = order!.discountMinor - taken;
  } else {
    discount = shareOf(d.discountMinor, items);
  }
  if (discount > items) discount = items;
  if (discount < 0n) discount = 0n;
  if (items - discount + d.deliveryFeeMinor <= 0n) return { posted: false };
  // Refunds that succeeded before recognition already released 2010 for this delivery: recognise only the rest.
  const [rf] = await tx
    .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
    .from(refunds)
    .where(and(eq(refunds.deliveryId, d.id), eq(refunds.state, "succeeded")));
  let left = BigInt(rf!.s);
  let product = items - discount;
  let delivery = d.deliveryFeeMinor;
  const fromProduct = left < product ? left : product;
  product -= fromProduct;
  left -= fromProduct;
  delivery -= left < delivery ? left : delivery;
  if (last) {
    // Order-level refunds (no delivery) that succeeded before the order's last delivery was recognised released 2010
    // (isRevenueRecognised is false for them until every delivery is recognised). We net them against the final
    // delivery's recognition, so 2010 clears. Any excess over this delivery's revenue stays in 2010 for finance.
    const [orf] = await tx
      .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
      .from(refunds)
      .where(and(eq(refunds.orderId, d.orderId), isNull(refunds.deliveryId), eq(refunds.state, "succeeded")));
    let rest = BigInt(orf!.s);
    const p2 = rest < product ? rest : product;
    product -= p2;
    rest -= p2;
    delivery -= rest < delivery ? rest : delivery;
  }
  if (product + delivery <= 0n) return { posted: false };
  const r = await postJournal(tx, recognitionEntry({ deliveryId: d.id, product: money(product, d.currency), delivery: money(delivery, d.currency) }));
  return { posted: r.posted };
}

// ---- webhooks -----------------------------------------------------------------------

export type WebhookResult = "captured" | "replayed" | "refund_updated" | "refund_recorded" | "dispute_updated" | "ignored" | "flagged";

/** A verified event we cannot (or must not) apply: warn, leave an audit row for finance, acknowledge with 200. */
async function flag(db: DbExec, log: Logger | undefined, rail: RailName, ev: WebhookEvent, reason: string, extra: Record<string, unknown> = {}): Promise<WebhookResult> {
  log?.warn({ rail, eventId: ev.eventId, kind: ev.kind, reason, ...extra }, "payments: webhook event not applied");
  await recordAudit(db, { actor: null, action: "payment.webhook_unapplied", entityType: "payment_webhook", entityId: `${rail}:${ev.eventId}`, after: { reason, kind: ev.kind, ...extra } });
  return "flagged";
}

/** Applies a verified provider event. Idempotent: replays are acknowledged without effect; nothing is dropped silently. */
export async function handleWebhookEvent(db: Db, rail: RailName, ev: WebhookEvent, log?: Logger, rails?: Rails): Promise<WebhookResult> {
  if (ev.kind === "ignored") return "ignored";
  if (ev.kind === "invoice_update") {
    // A webhook without a currency cannot be checked against the invoice: ignore its figures and use what the provider reports now.
    let obs: Observation = { providerId: ev.providerId, receivedMinor: ev.receivedMinor, lastPaymentAt: ev.lastPaymentAt, status: ev.status, currency: ev.currency ?? null };
    if (!obs.currency) {
      try {
        if (!rails || !rails.has("crypto")) throw new Error("no crypto rail");
        const pi = await (rails.get("crypto") as CryptoRail).getInvoice(ev.providerId);
        obs = { providerId: pi.providerId, receivedMinor: pi.receivedMinor, lastPaymentAt: pi.lastPaymentAt, status: pi.status, currency: pi.amount.currency };
      } catch {
        return flag(db, log, rail, ev, "crypto webhook without a currency and the provider could not confirm it", { providerId: ev.providerId });
      }
    }
    const currency = obs.currency;
    const { result } = await applyObservation(db, rails, obs);
    if (result === "currency_mismatch") return flag(db, log, rail, ev, "crypto webhook currency differs from the invoice", { providerId: ev.providerId, currency });
    if (result === "unknown") return flag(db, log, rail, ev, "unknown crypto invoice", { providerId: ev.providerId });
    return result === "captured" || result === "credited" ? "captured" : "replayed";
  }
  if (ev.kind === "unparsed") return flag(db, log, rail, ev, ev.reason, { type: ev.type });
  if (ev.kind === "dispute_update") {
    const r = await applyDisputeEvent(db, rail, ev);
    if (r === "flagged") return flag(db, log, rail, ev, "dispute event not applied", { providerDisputeId: ev.providerDisputeId, event: ev.event });
    return r === "replayed" ? "replayed" : "dispute_updated";
  }
  if (ev.kind === "capture_reversed") {
    // payments rows are immutable and have no state column (no migration in this change): record it for finance.
    // TODO(STATUS.md): reverse the ledger and mark the payment once disputes/reversals get a state.
    const [p] = await db.select({ id: payments.id }).from(payments).where(and(eq(payments.rail, rail), eq(payments.providerPaymentId, ev.providerPaymentId))).limit(1);
    return flag(db, log, rail, ev, `capture ${ev.type}`, { providerPaymentId: ev.providerPaymentId, paymentId: p?.id ?? null });
  }
  if (ev.kind === "capture_completed") {
    if (!ev.providerId) return flag(db, log, rail, ev, "capture without provider order id", { providerPaymentId: ev.providerPaymentId });
    const [intent] = await db.select().from(paymentIntents).where(and(eq(paymentIntents.rail, rail), eq(paymentIntents.providerId, ev.providerId))).limit(1);
    if (!intent) {
      // Not an order payment: a wallet top-up is credited once, here or by the buyer's capture call, whichever comes first.
      const topup = await findTopupByProviderId(db, rail, ev.providerId);
      if (topup) {
        try {
          const r = await db.transaction((tx) => creditTopup(tx, { topupId: topup.id, providerPaymentId: ev.providerPaymentId, amount: ev.amount, fee: ev.fee }));
          return r.credited ? "captured" : "replayed";
        } catch (e) {
          if (!(e instanceof ApiError && e.code === "account_erased")) throw e;
          // Money arrived for an erased account. No suspense account exists, so nothing is journaled: close the top-up (so the
          // provider's retries are acknowledged, not re-applied) and flag it for finance to refund by hand.
          if (topup.state === "failed") return "replayed";
          await db.transaction(async (tx) => {
            await tx.update(walletTopups).set({ state: "failed", providerPaymentId: ev.providerPaymentId, updatedAt: new Date() }).where(eq(walletTopups.id, topup.id));
            await flag(tx, log, rail, ev, "payment for an erased account (needs finance review)", { topupId: topup.id, providerPaymentId: ev.providerPaymentId, amountMinor: ev.amount.amountMinor.toString(), currency: ev.amount.currency });
          });
          return "flagged";
        }
      }
      return flag(db, log, rail, ev, "unknown payment intent", { providerId: ev.providerId, providerPaymentId: ev.providerPaymentId });
    }
    let orphanOut: CaptureOutcome | null = null;
    let paidOut: CaptureOutcome | null = null;
    const res = await db.transaction(async (tx): Promise<WebhookResult> => {
      const [order] = await tx.select({ state: orders.state }).from(orders).where(eq(orders.id, intent.orderId)).limit(1);
      const [already] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.rail, rail), eq(payments.providerPaymentId, ev.providerPaymentId))).limit(1);
      if (!already && order && (order.state === "cancelled" || intent.state === "expired" || intent.state === "failed")) {
        // Money arrived for a closed order. Record the payment so the books match the processor; finance refunds it.
        await flag(tx, log, rail, ev, `capture on ${order.state === "cancelled" ? "cancelled order" : `${intent.state} intent`}`, { orderId: intent.orderId, providerPaymentId: ev.providerPaymentId });
      }
      const out = await recordCapture(tx, { rail, intentId: intent.id, providerPaymentId: ev.providerPaymentId, amount: ev.amount, fee: ev.fee, raw: ev.raw });
      if (out.orphan) orphanOut = out;
      paidOut = out;
      return out.replayed ? "replayed" : "captured";
    });
    emitPaidEvent(db, paidOut);
    // Auto-refund after commit; if it fails the reconcile cron (reconcileOrphanCaptures) retries it.
    if (orphanOut && rails) {
      try {
        await refundOrphanCapture(db, rails, orphanOut);
      } catch (e) {
        log?.warn({ err: (e as Error).message }, "payments: orphan capture refund failed; reconcile will retry");
      }
    }
    return res;
  }
  // refund events
  return db.transaction(async (tx): Promise<WebhookResult> => {
    let refund: RefundRow | undefined;
    // Match by our id echoed back (custom_id), then by the provider's refund id.
    if (ev.reference) [refund] = await tx.select().from(refunds).where(eq(refunds.id, ev.reference)).limit(1);
    refund ??= (await tx.select().from(refunds).where(and(eq(refunds.rail, rail), eq(refunds.providerRefundId, ev.providerRefundId))).limit(1))[0];
    let payment: PaymentRow | undefined;
    if (refund) {
      [payment] = await tx.select().from(payments).where(eq(payments.id, refund.paymentId)).for("update");
    } else if (ev.providerPaymentId) {
      [payment] = await tx.select().from(payments).where(and(eq(payments.rail, rail), eq(payments.providerPaymentId, ev.providerPaymentId))).for("update");
      // A refund we issued whose provider id we have not stored yet (timeout) and that the provider did not echo back:
      // match it by payment + amount, but only when exactly one pending refund fits, and never for failures
      // (guessing wrong would fail a refund that is actually paid out).
      if (payment && ev.kind === "refund_completed") {
        const candidates = await tx
          .select()
          .from(refunds)
          .where(and(eq(refunds.paymentId, payment.id), eq(refunds.state, "pending"), isNull(refunds.providerRefundId), eq(refunds.amountMinor, ev.amount.amountMinor), sql`${refunds.idempotencyKey} not like 'webhook:%'`))
          .orderBy(refunds.createdAt)
          .limit(2);
        if (candidates.length > 1) return flag(tx, log, rail, ev, "refund event matches several pending refunds", { providerRefundId: ev.providerRefundId, candidates: candidates.map((c) => c.id) });
        refund = candidates[0];
      } else if (payment && ev.kind === "refund_failed") {
        const [maybe] = await tx.select({ id: refunds.id }).from(refunds).where(and(eq(refunds.paymentId, payment.id), eq(refunds.state, "pending"), isNull(refunds.providerRefundId), eq(refunds.amountMinor, ev.amount.amountMinor))).limit(1);
        if (maybe) return flag(tx, log, rail, ev, "refund failure that cannot be matched to a pending refund", { providerRefundId: ev.providerRefundId, candidate: maybe.id });
      }
    }
    if (!payment) return flag(tx, log, rail, ev, "refund event for an unknown payment", { providerRefundId: ev.providerRefundId, providerPaymentId: ev.providerPaymentId });
    if (refund) {
      // re-read under the lock
      [refund] = await tx.select().from(refunds).where(eq(refunds.id, refund.id)).limit(1);
      const before = refund!.state;
      const next = await finalizeRefund(tx, refund!, ev.kind === "refund_completed" ? "succeeded" : "failed", ev.providerRefundId);
      return next.state === before ? "replayed" : "refund_updated";
    }
    if (ev.kind === "refund_failed") return flag(tx, log, rail, ev, "refund failure for a refund we have no record of", { providerRefundId: ev.providerRefundId });
    // A refund made outside our system (e.g. in the PayPal dashboard): record it so the books match the provider.
    if (ev.amount.currency !== payment.currency) return flag(tx, log, rail, ev, "external refund in another currency", { providerRefundId: ev.providerRefundId, currency: ev.amount.currency });
    const already = await refundedSoFar(tx, payment.id);
    if (already + ev.amount.amountMinor > payment.amountMinor) {
      return flag(tx, log, rail, ev, "external refund exceeds the payment", { providerRefundId: ev.providerRefundId, amountMinor: ev.amount.amountMinor.toString(), refundable: (payment.amountMinor - already).toString() });
    }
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
