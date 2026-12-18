import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { orders, paymentIntents, payments, walletPromoLots, walletTransactions, wallets, type Db } from "@snapremote/db";
import { money } from "@snapremote/money";
import { recordAudit } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { walletCreditEntry, walletExpiryEntry } from "../ledger/rules.js";
import { recordCapture } from "../payments/service.js";
import { applyWalletMove, lockWallet, walletCreditedOnOrder, type WalletRow, type WalletTxRow } from "./core.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function getWallets(db: Db, userId: string): Promise<WalletRow[]> {
  return db.select().from(wallets).where(eq(wallets.userId, userId)).orderBy(asc(wallets.currency));
}

export async function listWalletTransactions(db: Db, userId: string, o: { currency?: string; limit: number; offset: number }): Promise<(WalletTxRow & { currency: string })[]> {
  const rows = await db
    .select({ t: walletTransactions, currency: wallets.currency })
    .from(walletTransactions)
    .innerJoin(wallets, eq(wallets.id, walletTransactions.walletId))
    .where(and(eq(wallets.userId, userId), o.currency ? eq(wallets.currency, o.currency) : undefined))
    .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
    .limit(o.limit)
    .offset(o.offset);
  return rows.map((r) => ({ ...r.t, currency: r.currency }));
}

/** Soonest-expiring unspent promo lot per wallet, for display. */
export async function nextPromoExpiry(db: Db, walletId: string): Promise<{ amountMinor: bigint; expiresAt: Date } | null> {
  const [lot] = await db
    .select()
    .from(walletPromoLots)
    .where(and(eq(walletPromoLots.walletId, walletId), eq(walletPromoLots.expired, false), sql`${walletPromoLots.remainingMinor} > 0`))
    .orderBy(asc(walletPromoLots.expiresAt))
    .limit(1);
  return lot ? { amountMinor: lot.remainingMinor, expiresAt: lot.expiresAt } : null;
}

// ---- paying an order from the wallet -----------------------------------------------------------------------------

export interface WalletPayResult {
  orderId: string;
  paidMinor: bigint;
  remainingMinor: bigint;
  orderState: string;
  walletBalanceMinor: bigint;
  replayed: boolean;
}

/**
 * Pays an order, fully or partly, from the buyer's wallet. Without `amountMinor` it takes as much as the wallet
 * holds, up to what the order still owes. Lock order: order, then wallet. Idempotent per key.
 */
export async function payOrderFromWallet(db: Db, a: { userId: string; orderId: string; amountMinor?: bigint; idempotencyKey: string }): Promise<WalletPayResult> {
  if (a.amountMinor !== undefined && a.amountMinor <= 0n) throw new ApiError(400, "invalid_amount", "Amount must be positive");
  const intentKey = `wallet:${a.orderId}:${a.idempotencyKey}`;
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(and(eq(orders.id, a.orderId), eq(orders.userId, a.userId))).for("update");
    if (!order) throw new ApiError(404, "not_found", "Order not found");
    const [paidRow] = await tx.select({ s: sql<string>`coalesce(sum(${payments.amountMinor}), 0)::text` }).from(payments).where(eq(payments.orderId, order.id));
    const [prior] = await tx.select().from(paymentIntents).where(eq(paymentIntents.idempotencyKey, intentKey)).limit(1);
    if (prior) {
      if (prior.orderId !== order.id || (a.amountMinor !== undefined && prior.amountMinor !== a.amountMinor)) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
      const w = await lockWallet(tx, a.userId, order.currency);
      const paid = BigInt(paidRow!.s);
      return { orderId: order.id, paidMinor: prior.amountMinor, remainingMinor: order.totalMinor > paid ? order.totalMinor - paid : 0n, orderState: order.state, walletBalanceMinor: w.balanceMinor, replayed: true };
    }
    if (order.state !== "draft" && order.state !== "awaiting_payment") throw new ApiError(409, "order_not_payable", `Order is ${order.state}`);
    const due = order.totalMinor - BigInt(paidRow!.s);
    if (due <= 0n) throw new ApiError(409, "order_not_payable", "Order is already fully paid");
    const wallet = await lockWallet(tx, a.userId, order.currency);
    let spend: bigint;
    if (a.amountMinor === undefined) spend = wallet.balanceMinor < due ? wallet.balanceMinor : due;
    else {
      if (a.amountMinor > due) throw new ApiError(409, "amount_exceeds_due", `The order has ${due} left to pay`);
      spend = a.amountMinor;
    }
    if (spend <= 0n || wallet.balanceMinor < spend) throw new ApiError(409, "insufficient_funds", `Wallet balance is ${wallet.balanceMinor}`);

    const providerId = `wallet:${randomUUID()}`;
    const [intent] = await tx
      .insert(paymentIntents)
      .values({ orderId: order.id, rail: "wallet", state: "pending", amountMinor: spend, currency: order.currency, providerId, idempotencyKey: intentKey })
      .returning();
    const moved = await applyWalletMove(tx, { userId: a.userId, currency: order.currency, kind: "spend", amountMinor: -spend, postingKey: `wallet:spend:${intent!.id}`, orderId: order.id, reason: `Order ${order.ref}` });
    const out = await recordCapture(tx, { rail: "wallet", intentId: intent!.id, providerPaymentId: providerId, amount: money(spend, order.currency), fee: null, raw: { wallet: true, walletTransactionId: moved.transaction.id } });
    // Other rails' open intents were sized for the old amount due: close them so a late capture cannot overpay.
    await tx
      .update(paymentIntents)
      .set({ state: "expired", updatedAt: new Date() })
      .where(and(eq(paymentIntents.orderId, order.id), ne(paymentIntents.rail, "wallet"), inArray(paymentIntents.state, ["created", "pending"])));
    const [after] = await tx.select({ state: orders.state }).from(orders).where(eq(orders.id, order.id)).limit(1);
    return { orderId: order.id, paidMinor: out.payment!.amountMinor, remainingMinor: due - spend, orderState: after!.state, walletBalanceMinor: moved.wallet.balanceMinor, replayed: false };
  });
}

// ---- credits ------------------------------------------------------------------------------------------------------

export interface IssueCreditArgs {
  userId: string;
  currency: string;
  amountMinor: bigint;
  reason: string;
  kind: "care" | "promo";
  idempotencyKey: string;
  orderId?: string | null;
  careIssueId?: string | null;
  proposalId?: string | null;
  expiresAt?: Date;
  actor: Principal | null;
  /** For non-admin staff: the per-order cap in minor units. The cumulative check (with refunds) runs under the order lock. */
  capMinor?: bigint | null;
  /** Sum of refunds by care/proposals on the order, supplied by the caller (it lives in the refunds table). */
  refundsOnOrder?: (tx: Tx, orderId: string) => Promise<bigint>;
}

export interface IssueCreditResult {
  transaction: WalletTxRow;
  wallet: WalletRow;
  replayed: boolean;
}

/** Credits a wallet from support (Dr 4200 / Cr 2000). Once per idempotency key; a key reused with other parameters is a 409. */
export async function issueWalletCredit(db: Db, a: IssueCreditArgs): Promise<IssueCreditResult> {
  if (a.amountMinor <= 0n) throw new ApiError(400, "invalid_amount", "Credit amount must be positive");
  if (a.kind === "promo" && !a.expiresAt) throw new ApiError(422, "expiry_required", "Promotional credit needs an expiry date");
  if (a.kind === "promo" && a.expiresAt!.getTime() <= Date.now()) throw new ApiError(422, "expiry_in_past", "Promotional credit must expire in the future");
  const postingKey = a.proposalId ? `credit:proposal:${a.proposalId}` : `credit:${a.userId}:${a.idempotencyKey}`;
  return db.transaction(async (tx) => {
    if (a.orderId) {
      const [o] = await tx.select({ userId: orders.userId, currency: orders.currency }).from(orders).where(eq(orders.id, a.orderId)).limit(1);
      if (!o || o.userId !== a.userId || o.currency !== a.currency) throw new ApiError(400, "invalid_order", "Order does not belong to this customer or uses another currency");
      // Serialises with refund/credit caps on the same order (same lock name the care and proposal paths use).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`care-cap:${a.orderId}`}))`);
    }
    const [prior] = await tx.select().from(walletTransactions).where(eq(walletTransactions.postingKey, postingKey)).limit(1);
    if (prior) {
      const kindOk = prior.kind === (a.kind === "promo" ? "promo_credit" : "credit");
      if (prior.amountMinor !== a.amountMinor || !kindOk || prior.orderId !== (a.orderId ?? null)) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
      const w = await lockWallet(tx, a.userId, a.currency);
      return { transaction: prior, wallet: w, replayed: true };
    }
    if (a.capMinor !== undefined && a.capMinor !== null && a.kind === "care") {
      if (!a.orderId) throw new ApiError(422, "order_required", "A support credit within your limit must name the order it relates to");
      const used = (await walletCreditedOnOrder(tx, a.orderId)) + (a.refundsOnOrder ? await a.refundsOnOrder(tx, a.orderId) : 0n);
      if (a.amountMinor > a.capMinor || used + a.amountMinor > a.capMinor) throw new ApiError(403, "refund_limit_exceeded", `Refunds and credits by your role on this order are capped at ${a.capMinor} minor units in total; ask an admin for more`);
    }
    const res = await applyWalletMove(tx, {
      userId: a.userId,
      currency: a.currency,
      kind: a.kind === "promo" ? "promo_credit" : "credit",
      amountMinor: a.amountMinor,
      postingKey,
      orderId: a.orderId ?? null,
      careIssueId: a.careIssueId ?? null,
      proposalId: a.proposalId ?? null,
      createdBy: a.actor?.type === "staff" ? a.actor.id : null,
      reason: a.reason,
      promoExpiresAt: a.expiresAt,
    });
    await postJournal(tx, walletCreditEntry({ walletTxId: res.transaction.id, amount: money(a.amountMinor, a.currency), promo: a.kind === "promo" }));
    if (a.actor) {
      await recordAudit(tx, { actor: a.actor, action: "wallet.credit", entityType: "wallet", entityId: res.wallet.id, after: { walletTransactionId: res.transaction.id, kind: res.transaction.kind, amountMinor: a.amountMinor.toString(), currency: a.currency, orderId: a.orderId ?? null, proposalId: a.proposalId ?? null } });
    }
    return { transaction: res.transaction, wallet: res.wallet, replayed: false };
  });
}

// ---- promo expiry (run from the pg-boss worker) --------------------------------------------------------------------

/** Expires promotional lots past their date: deducts the unspent part and posts Dr 2000 / Cr 4200. Safe to repeat. */
export async function expirePromoCredits(db: Db, o: { now?: Date; limit?: number } = {}): Promise<{ lots: number; expiredMinor: bigint }> {
  const now = o.now ?? new Date();
  const due = await db
    .select({ id: walletPromoLots.id, walletId: walletPromoLots.walletId })
    .from(walletPromoLots)
    .where(and(eq(walletPromoLots.expired, false), sql`${walletPromoLots.expiresAt} <= ${now}`))
    .orderBy(asc(walletPromoLots.expiresAt))
    .limit(o.limit ?? 200);
  let lots = 0;
  let expiredMinor = 0n;
  for (const d of due) {
    const done = await db.transaction(async (tx) => {
      // Wallet first, then the lot: the same order a spend takes, so the two cannot deadlock.
      const [w] = await tx.select().from(wallets).where(eq(wallets.id, d.walletId)).for("update");
      const [lot] = await tx.select().from(walletPromoLots).where(eq(walletPromoLots.id, d.id)).for("update");
      if (!lot || lot.expired) return 0n;
      await tx.update(walletPromoLots).set({ expired: true, remainingMinor: 0n }).where(eq(walletPromoLots.id, lot.id));
      const left = lot.remainingMinor;
      if (left === 0n) return 0n;
      const balance = w!.balanceMinor - left;
      await tx.update(wallets).set({ balanceMinor: balance, promoMinor: w!.promoMinor - left, updatedAt: new Date() }).where(eq(wallets.id, w!.id));
      await tx.insert(walletTransactions).values({ walletId: w!.id, kind: "promo_expiry", amountMinor: -left, promoPartMinor: -left, balanceAfterMinor: balance, postingKey: `promo_lot:${lot.id}:expire`, reason: "Promotional credit expired" });
      await postJournal(tx, walletExpiryEntry({ lotId: lot.id, amount: money(left, w!.currency) }));
      return left;
    });
    lots++;
    expiredMinor += done;
  }
  return { lots, expiredMinor };
}
