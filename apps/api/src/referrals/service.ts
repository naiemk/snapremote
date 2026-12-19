import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { deliveries, orders, referralCodes, referrals, refunds, users, walletPromoLots, walletTransactions, wallets } from "@snapremote/db";
import { money } from "@snapremote/money";
import { recordAudit, type DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { walletCreditEntry, walletCreditReversalEntry } from "../ledger/rules.js";
import { applyWalletMove, expireDueLots, lockWallet } from "../wallet/core.js";

type RefRow = typeof referrals.$inferSelect;

/** What a successful referral pays the referrer, in minor units. Code, not data: change it in review. */
export const REFERRAL_REWARD_MINOR: Record<string, bigint> = { USD: 500n, EUR: 500n, GBP: 400n, CAD: 700n, SEK: 5000n, TRY: 15000n };

/** The reward is promotional credit (reported apart from goodwill) and lapses if unused. */
export const REFERRAL_CREDIT_DAYS = 90;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode(): string {
  const b = randomBytes(8);
  return Array.from(b, (x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join("");
}

/** The buyer's code, created on first use. Safe under concurrency (unique per buyer and per code). */
export async function ensureReferralCode(db: DbExec, userId: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const [row] = await db.select().from(referralCodes).where(eq(referralCodes.userId, userId)).limit(1);
    if (row) return row.code;
    await db.insert(referralCodes).values({ userId, code: newCode() }).onConflictDoNothing();
  }
  throw new ApiError(500, "referral_code_unavailable", "Could not create a referral code");
}

/** Mailbox identity: lowercase, no "+tag", and no dots for gmail, so alias accounts match each other. */
export function normalizeEmail(email: string): string {
  const [rawLocal = "", rawDomain = ""] = email.trim().toLowerCase().split("@");
  const domain = rawDomain === "googlemail.com" ? "gmail.com" : rawDomain;
  let local = rawLocal.split("+")[0]!;
  if (domain === "gmail.com") local = local.replaceAll(".", "");
  return `${local}@${domain}`;
}

export async function claimReferral(db: DbExec, a: { userId: string; code: string; idempotencyKey: string }): Promise<{ referral: RefRow; replayed: boolean }> {
  // Serialise this buyer's claims so a double tap cannot race the unique index into a 500.
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`referral-claim:${a.userId}`}))`);
  const [existing] = await db.select().from(referrals).where(eq(referrals.referredId, a.userId)).limit(1);
  if (existing) {
    if (existing.idempotencyKey === a.idempotencyKey && existing.code === a.code) return { referral: existing, replayed: true };
    throw new ApiError(409, "already_referred", "You have already used a referral code");
  }
  const [owner] = await db.select().from(referralCodes).where(eq(referralCodes.code, a.code)).limit(1);
  if (!owner) throw new ApiError(404, "unknown_code", "That referral code does not exist");
  if (owner.userId === a.userId) throw new ApiError(422, "self_referral", "You cannot use your own referral code");
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, a.userId)).limit(1);
  const [them] = await db.select({ email: users.email }).from(users).where(eq(users.id, owner.userId)).limit(1);
  if (!me || !them) throw new ApiError(404, "not_found", "Account not found");
  if (normalizeEmail(me.email) === normalizeEmail(them.email)) throw new ApiError(422, "self_referral", "You cannot use your own referral code");
  // Lock the buyer's orders (capture locks the same row) so a payment cannot slip in between this check and the insert.
  await db.select({ id: orders.id }).from(orders).where(eq(orders.userId, a.userId)).for("update");
  // The reward is for new customers: anyone who has already paid for an order is not one.
  const [paid] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.userId, a.userId), isNotNull(orders.paidAt))).limit(1);
  if (paid) throw new ApiError(422, "not_a_new_customer", "Referral codes can only be used before your first paid order");
  const [row] = await db.insert(referrals).values({ referrerId: owner.userId, referredId: a.userId, code: a.code, idempotencyKey: a.idempotencyKey }).returning();
  return { referral: row!, replayed: false };
}

/** Closes a pending referral for good (no reward will ever be paid) and records why. */
async function closeReferral(tx: DbExec, ref: RefRow, reason: string, orderId: string | null): Promise<void> {
  await tx.update(referrals).set({ state: "void", voidedAt: new Date() }).where(eq(referrals.id, ref.id));
  await recordAudit(tx, { actor: null, system: true, action: "referral.reward_refused", entityType: "referral", entityId: ref.id, before: { state: "pending" }, after: { state: "void", reason, orderId } });
}

/** Account erasure: pending referrals whose referrer is erased can never pay out, so close them now. */
export async function closePendingReferralsOfReferrer(tx: DbExec, referrerId: string): Promise<void> {
  const pending = await tx.select().from(referrals).where(and(eq(referrals.referrerId, referrerId), eq(referrals.state, "pending"))).for("update");
  for (const ref of pending) await closeReferral(tx, ref, "referrer_erased", null);
}

/**
 * Called in the same transaction that marks a delivery delivered. Credits the referrer's wallet once, when the referred
 * buyer's first good order is delivered. The referral row is locked and the wallet posting key is per referral, so repeats
 * and concurrent deliveries pay exactly once.
 *
 * Good standing is checked at delivery time (state paid/in_progress/completed, net of refunds above zero and at least the
 * reward); a refund after the reward is handled by voiding the referral, which takes the unspent credit back.
 */
export async function rewardReferralOnDelivery(tx: DbExec, orderId: string): Promise<{ rewarded: boolean }> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order?.paidAt) return { rewarded: false };
  // Lock order matches erasure (users first, then the referral): peek, lock the referrer, then lock and re-check the referral.
  const [peek] = await tx.select({ referrerId: referrals.referrerId }).from(referrals).where(and(eq(referrals.referredId, order.userId), eq(referrals.state, "pending"))).limit(1);
  if (!peek) return { rewarded: false };
  const [referrer] = await tx.select({ anonymisedAt: users.anonymisedAt }).from(users).where(eq(users.id, peek.referrerId)).for("share").limit(1);
  const [ref] = await tx.select().from(referrals).where(and(eq(referrals.referredId, order.userId), eq(referrals.state, "pending"))).for("update");
  if (!ref) return { rewarded: false };
  if (!["paid", "in_progress", "completed"].includes(order.state)) return { rewarded: false };
  const [r] = await tx.select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.orderId, order.id), inArray(refunds.state, ["pending", "succeeded"])));
  const net = order.totalMinor - BigInt(r!.s);
  if (net <= 0n) return { rewarded: false };
  // An erased referrer cannot be credited (wallet credits refuse erased accounts): close the referral, never block delivery.
  if (!referrer || referrer.anonymisedAt) {
    await closeReferral(tx, ref, "referrer_erased", order.id);
    return { rewarded: false };
  }
  const amount = REFERRAL_REWARD_MINOR[order.currency];
  if (!amount) {
    await closeReferral(tx, ref, "no_reward_for_currency", order.id);
    return { rewarded: false };
  }
  if (net < amount) return { rewarded: false }; // too small to be worth the reward: a later order may qualify
  // Same recipient phone or address as any of the referrer's own orders: the same household farming credit.
  const own = await tx.execute(sql`
    select 1
    from ${deliveries} d
    join ${deliveries} rd on rd.id <> d.id
    join ${orders} ro on ro.id = rd.order_id and ro.user_id = ${ref.referrerId}
    where d.order_id = ${order.id}
      and ( (d.address_snapshot->'recipient'->>'phone' is not null and d.address_snapshot->'recipient'->>'phone' = rd.address_snapshot->'recipient'->>'phone')
         or (d.address_snapshot->'address'->'fields' is not null and d.address_snapshot->'address'->'fields' = rd.address_snapshot->'address'->'fields') )
    limit 1`);
  if (own.rows.length) {
    await closeReferral(tx, ref, "same_recipient_or_address_as_referrer", order.id);
    return { rewarded: false };
  }
  const res = await applyWalletMove(tx as Parameters<typeof applyWalletMove>[0], {
    userId: ref.referrerId,
    currency: order.currency,
    kind: "promo_credit",
    amountMinor: amount,
    postingKey: `referral:${ref.id}`,
    reason: "Referral reward",
    promoExpiresAt: new Date(Date.now() + REFERRAL_CREDIT_DAYS * 86_400_000),
  });
  if (!res.replayed) await postJournal(tx as Parameters<typeof postJournal>[0], walletCreditEntry({ walletTxId: res.transaction.id, amount: money(amount, order.currency), promo: true }));
  await tx
    .update(referrals)
    .set({ state: "rewarded", rewardMinor: amount, rewardCurrency: order.currency, rewardOrderId: order.id, rewardWalletTxId: res.transaction.id, rewardedAt: new Date() })
    .where(eq(referrals.id, ref.id));
  await recordAudit(tx, { actor: null, system: true, action: "referral.reward", entityType: "referral", entityId: ref.id, after: { referrerId: ref.referrerId, referredId: ref.referredId, orderId: order.id, amountMinor: amount.toString(), currency: order.currency, walletTransactionId: res.transaction.id } });
  return { rewarded: true };
}

/**
 * Voids a rewarded referral: takes back what is left of the reward's own promo lot (never cash, never another lot), with the
 * mirror journal entry, then marks the referral void. Spent credit is not recovered; an expired lot gives 0. Idempotent:
 * the wallet transaction is keyed per referral. The lot is the one created in the reward's transaction (same wallet,
 * created_at, amount), so it is found without a schema link.
 */
export async function voidRewardedReferral(tx: DbExec, ref: RefRow): Promise<{ clawedBackMinor: bigint }> {
  const q = tx as Parameters<typeof lockWallet>[0];
  const currency = ref.rewardCurrency!;
  const w0 = await lockWallet(q, ref.referrerId, currency);
  const [prior] = await tx.select().from(walletTransactions).where(eq(walletTransactions.postingKey, `referral:${ref.id}:void`)).limit(1);
  let clawed = prior ? -prior.amountMinor : 0n;
  if (!prior) {
    const w = (await expireDueLots(q, w0)).wallet; // an overdue lot is swept (and journaled) first, so it is not reversed twice
    const [lot] = await tx
      .select()
      .from(walletPromoLots)
      .where(and(eq(walletPromoLots.walletId, w.id), sql`${walletPromoLots.createdAt} = (select created_at from wallet_transactions where id = ${ref.rewardWalletTxId})`, eq(walletPromoLots.amountMinor, ref.rewardMinor!)))
      .for("update");
    const take = lot && !lot.expired && lot.expiresAt > new Date() ? lot.remainingMinor : 0n;
    if (take > 0n) {
      await tx.update(walletPromoLots).set({ remainingMinor: 0n, expired: true }).where(eq(walletPromoLots.id, lot!.id));
      const balance = w.balanceMinor - take;
      await tx.update(wallets).set({ balanceMinor: balance, promoMinor: w.promoMinor - take, updatedAt: new Date() }).where(eq(wallets.id, w.id));
      const [row] = await tx
        .insert(walletTransactions)
        .values({ walletId: w.id, kind: "promo_expiry", amountMinor: -take, promoPartMinor: -take, balanceAfterMinor: balance, postingKey: `referral:${ref.id}:void`, reason: "Referral reward reversed" })
        .returning();
      await postJournal(tx as Parameters<typeof postJournal>[0], walletCreditReversalEntry({ walletTxId: row!.id, amount: money(take, currency) }));
      clawed = take;
    }
  }
  await tx.update(referrals).set({ state: "void", voidedAt: new Date() }).where(eq(referrals.id, ref.id));
  return { clawedBackMinor: clawed };
}
