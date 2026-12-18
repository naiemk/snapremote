import { and, asc, eq, gt, sql } from "drizzle-orm";
import { walletPromoLots, walletTransactions, wallets } from "@snapremote/db";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";

export type WalletRow = typeof wallets.$inferSelect;
export type WalletTxRow = typeof walletTransactions.$inferSelect;
export type WalletTxKind = "topup" | "spend" | "refund" | "credit" | "promo_credit" | "promo_expiry";

/** A pool or a transaction. The wallet primitives must run inside a transaction so the lock holds. */
type Q = DbExec & { select: DbExec["select"] };

/** Returns the buyer's wallet for a currency, created on first use, with its row locked until the transaction ends. */
export async function lockWallet(tx: Q, userId: string, currency: string): Promise<WalletRow> {
  await tx.insert(wallets).values({ userId, currency }).onConflictDoNothing();
  const [w] = await tx.select().from(wallets).where(and(eq(wallets.userId, userId), eq(wallets.currency, currency))).for("update");
  return w!;
}

export interface WalletMove {
  userId: string;
  currency: string;
  kind: Exclude<WalletTxKind, "promo_expiry">;
  /** Signed: positive adds to the balance (topup, refund, credit, promo_credit), negative spends. */
  amountMinor: bigint;
  /** One wallet transaction per key: a repeat returns the first result and changes nothing. */
  postingKey: string;
  orderId?: string | null;
  careIssueId?: string | null;
  proposalId?: string | null;
  topupId?: string | null;
  refundId?: string | null;
  createdBy?: string | null;
  reason?: string | null;
  /** promo_credit only. */
  promoExpiresAt?: Date;
}

export interface WalletMoveResult {
  wallet: WalletRow;
  transaction: WalletTxRow;
  replayed: boolean;
}

/**
 * The only writer of wallet balances. Locks the wallet row, applies one signed movement, keeps promo lots in step
 * and appends a wallet transaction. Spending never takes the balance below zero (checked here and by a DB constraint).
 * Does not post the journal: the caller posts the matching entry in the same transaction.
 */
export async function applyWalletMove(tx: Q, m: WalletMove): Promise<WalletMoveResult> {
  const wallet = await lockWallet(tx, m.userId, m.currency);
  const [prior] = await tx.select().from(walletTransactions).where(eq(walletTransactions.postingKey, m.postingKey)).limit(1);
  if (prior) return { wallet, transaction: prior, replayed: true };
  if (m.amountMinor === 0n) throw new ApiError(400, "invalid_amount", "Amount must not be zero");
  if (m.kind === "spend" ? m.amountMinor > 0n : m.amountMinor < 0n) throw new ApiError(500, "wallet_sign", `Wrong sign for a ${m.kind} movement`);

  let promoPart = 0n;
  let promoDelta = 0n;
  if (m.kind === "promo_credit") {
    if (!m.promoExpiresAt) throw new ApiError(400, "expiry_required", "Promotional credit needs an expiry date");
    await tx.insert(walletPromoLots).values({ walletId: wallet.id, amountMinor: m.amountMinor, remainingMinor: m.amountMinor, expiresAt: m.promoExpiresAt });
    promoPart = m.amountMinor;
    promoDelta = m.amountMinor;
  } else if (m.kind === "spend") {
    const need = -m.amountMinor;
    if (wallet.balanceMinor < need) throw new ApiError(409, "insufficient_funds", `Wallet balance is ${wallet.balanceMinor}`);
    // Promotional credit goes first, earliest expiry first. Lots already past their expiry are not spendable.
    const lots = await tx
      .select()
      .from(walletPromoLots)
      .where(and(eq(walletPromoLots.walletId, wallet.id), eq(walletPromoLots.expired, false), gt(walletPromoLots.remainingMinor, 0n), gt(walletPromoLots.expiresAt, new Date())))
      .orderBy(asc(walletPromoLots.expiresAt), asc(walletPromoLots.createdAt))
      .for("update");
    let left = need;
    for (const lot of lots) {
      if (left === 0n) break;
      const take = lot.remainingMinor < left ? lot.remainingMinor : left;
      await tx.update(walletPromoLots).set({ remainingMinor: lot.remainingMinor - take }).where(eq(walletPromoLots.id, lot.id));
      left -= take;
      promoPart += take;
    }
    promoDelta = -promoPart;
    promoPart = -promoPart;
  }
  const balance = wallet.balanceMinor + m.amountMinor;
  const [updated] = await tx
    .update(wallets)
    .set({ balanceMinor: balance, promoMinor: wallet.promoMinor + promoDelta, updatedAt: new Date() })
    .where(eq(wallets.id, wallet.id))
    .returning();
  const [row] = await tx
    .insert(walletTransactions)
    .values({
      walletId: wallet.id,
      kind: m.kind,
      amountMinor: m.amountMinor,
      promoPartMinor: promoPart,
      balanceAfterMinor: balance,
      orderId: m.orderId ?? null,
      careIssueId: m.careIssueId ?? null,
      proposalId: m.proposalId ?? null,
      topupId: m.topupId ?? null,
      refundId: m.refundId ?? null,
      createdBy: m.createdBy ?? null,
      reason: m.reason ?? null,
      postingKey: m.postingKey,
    })
    .returning();
  return { wallet: updated!, transaction: row!, replayed: false };
}

/** Wallet credits already issued against an order by support (they count toward the per-order care cap with refunds). */
export async function walletCreditedOnOrder(tx: Q, orderId: string, exceptTxId?: string): Promise<bigint> {
  const [s] = await tx
    .select({ s: sql<string>`coalesce(sum(${walletTransactions.amountMinor}), 0)::text` })
    .from(walletTransactions)
    .where(and(eq(walletTransactions.orderId, orderId), eq(walletTransactions.kind, "credit"), exceptTxId ? sql`${walletTransactions.id} <> ${exceptTxId}` : undefined));
  return BigInt(s!.s);
}
