import { and, asc, eq, gt, sql } from "drizzle-orm";
import { walletPromoLots, walletTransactions, wallets } from "@snapremote/db";
import { money } from "@snapremote/money";
import type { DbExec } from "../audit.js";
import { assertAccountLive } from "../account/guard.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { walletExpiryEntry } from "../ledger/rules.js";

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
  /** refund only: the part that returns as promotional credit, with each lot's original expiry. */
  promoRestore?: { expiresAt: Date; amountMinor: bigint }[];
}

/**
 * Expires this wallet's promo lots that are past their date (deducts the unspent part, posts Dr 2000 / Cr 4200).
 * The caller holds the wallet lock. Returns the wallet as it stands afterwards. Safe to repeat.
 */
export async function expireDueLots(tx: Q, wallet: WalletRow, now = new Date(), onlyLotId?: string): Promise<{ wallet: WalletRow; expiredMinor: bigint; lots: number }> {
  const lots = await tx
    .select()
    .from(walletPromoLots)
    .where(and(eq(walletPromoLots.walletId, wallet.id), eq(walletPromoLots.expired, false), sql`${walletPromoLots.expiresAt} <= ${now}`, onlyLotId ? eq(walletPromoLots.id, onlyLotId) : undefined))
    .orderBy(asc(walletPromoLots.expiresAt))
    .for("update");
  let w = wallet;
  let expiredMinor = 0n;
  for (const lot of lots) {
    await tx.update(walletPromoLots).set({ expired: true, remainingMinor: 0n }).where(eq(walletPromoLots.id, lot.id));
    const left = lot.remainingMinor;
    if (left === 0n) continue;
    const balance = w.balanceMinor - left;
    const [u] = await tx.update(wallets).set({ balanceMinor: balance, promoMinor: w.promoMinor - left, updatedAt: new Date() }).where(eq(wallets.id, w.id)).returning();
    w = u!;
    await tx.insert(walletTransactions).values({ walletId: w.id, kind: "promo_expiry", amountMinor: -left, promoPartMinor: -left, balanceAfterMinor: balance, postingKey: `promo_lot:${lot.id}:expire`, reason: "Promotional credit expired" });
    await postJournal(tx, walletExpiryEntry({ lotId: lot.id, amount: money(left, w.currency) }));
    expiredMinor += left;
  }
  return { wallet: w, expiredMinor, lots: lots.length };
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
  if (m.amountMinor > 0n) await assertAccountLive(tx, m.userId);
  let wallet = await lockWallet(tx, m.userId, m.currency);
  const [prior] = await tx.select().from(walletTransactions).where(eq(walletTransactions.postingKey, m.postingKey)).limit(1);
  if (prior) return { wallet, transaction: prior, replayed: true };
  // Lots past their date are expired here, under the lock, so a spend never meets (or trips over) an unswept lot.
  wallet = (await expireDueLots(tx, wallet)).wallet;
  if (m.amountMinor === 0n) throw new ApiError(400, "invalid_amount", "Amount must not be zero");
  if (m.kind === "spend" ? m.amountMinor > 0n : m.amountMinor < 0n) throw new ApiError(500, "wallet_sign", `Wrong sign for a ${m.kind} movement`);

  let promoPart = 0n;
  let promoDelta = 0n;
  let promoLots: { expiresAt: string; amountMinor: string }[] | null = null;
  if (m.kind === "refund" && m.promoRestore?.length) {
    for (const r of m.promoRestore) {
      await tx.insert(walletPromoLots).values({ walletId: wallet.id, amountMinor: r.amountMinor, remainingMinor: r.amountMinor, expiresAt: r.expiresAt });
      promoPart += r.amountMinor;
    }
    promoDelta = promoPart;
    promoLots = m.promoRestore.map((r) => ({ expiresAt: r.expiresAt.toISOString(), amountMinor: r.amountMinor.toString() }));
  }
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
    const used: { expiresAt: string; amountMinor: string }[] = [];
    for (const lot of lots) {
      if (left === 0n) break;
      const take = lot.remainingMinor < left ? lot.remainingMinor : left;
      await tx.update(walletPromoLots).set({ remainingMinor: lot.remainingMinor - take }).where(eq(walletPromoLots.id, lot.id));
      left -= take;
      promoPart += take;
      used.push({ expiresAt: lot.expiresAt.toISOString(), amountMinor: take.toString() });
    }
    if (used.length) promoLots = used;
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
      promoLots,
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
  // A refund of promo credit whose lot is already past its date comes back expired: sweep it straight away.
  const swept = promoLots && m.kind === "refund" ? (await expireDueLots(tx, updated!)).wallet : updated!;
  return { wallet: swept, transaction: row!, replayed: false };
}

/** Wallet credits already issued against an order by support (they count toward the per-order care cap with refunds). */
export async function walletCreditedOnOrder(tx: Q, orderId: string, exceptTxId?: string): Promise<bigint> {
  const [s] = await tx
    .select({ s: sql<string>`coalesce(sum(${walletTransactions.amountMinor}), 0)::text` })
    .from(walletTransactions)
    .where(and(eq(walletTransactions.orderId, orderId), eq(walletTransactions.kind, "credit"), exceptTxId ? sql`${walletTransactions.id} <> ${exceptTxId}` : undefined));
  return BigInt(s!.s);
}
