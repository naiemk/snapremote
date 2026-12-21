import { and, desc, eq } from "drizzle-orm";
import { addresses, recipients, walletTopups, type Db } from "@snapremote/db";
import { money, type Money } from "@snapremote/money";
import { recordAudit } from "../audit.js";
import { assertAccountLive } from "../account/guard.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { topupEntry, topupFeeEntry } from "../ledger/rules.js";
import { RailError, type RailName } from "../payments/rail.js";
import type { Rails } from "../payments/rails.js";
import { applyWalletMove } from "./core.js";
import { hostedUrlOf, insertInvoice } from "../payments/crypto-settle.js";
import { assertLiveGate } from "../compliance/service.js";
import { assertRailAllowed } from "../payments/rail-settings.js";
import { assertFakeAllowed } from "../payments/fake-gate.js";

export type TopupRow = typeof walletTopups.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface StartTopupArgs {
  userId: string;
  amountMinor: bigint;
  currency: string;
  rail?: RailName;
  idempotencyKey: string;
}

/** Creates (or replays) a top-up with the provider. Nothing is credited until the capture is confirmed. */
export async function startTopup(db: Db, rails: Rails, a: StartTopupArgs): Promise<{ topup: TopupRow; approvalUrl: string | null; replayed: boolean }> {
  if (a.amountMinor <= 0n) throw new ApiError(400, "invalid_amount", "Top-up amount must be positive");
  if (a.amountMinor > rails.topupMax()) throw new ApiError(400, "topup_too_large", `Top-up amount exceeds the maximum of ${rails.topupMax()} minor units`);
  const railName = a.rail ?? rails.defaultRail;
  const rail = rails.get(railName);
  await assertFakeAllowed(db, rails, railName, a.userId);
  // The buyer's country, when we know it (their latest address); otherwise the rail must be enabled in the default market (most restrictive reading).
  const [adr] = await db.select({ c: addresses.countryCode }).from(addresses).innerJoin(recipients, eq(recipients.id, addresses.recipientId)).where(eq(recipients.userId, a.userId)).orderBy(desc(addresses.createdAt)).limit(1);
  await assertRailAllowed(db, railName, adr?.c ?? null);
  await assertLiveGate(db, rail);
  const find = async () => (await db.select().from(walletTopups).where(and(eq(walletTopups.userId, a.userId), eq(walletTopups.idempotencyKey, a.idempotencyKey))).limit(1))[0];
  const same = (t: TopupRow) => t.amountMinor === a.amountMinor && t.currency === a.currency && t.rail === railName;
  const urlFor = async (t: TopupRow) => (railName === "crypto" ? hostedUrlOf(db, { topupId: t.id }) : t.providerId && rail.approvalUrlFor ? rail.approvalUrlFor(t.providerId) : null);
  const prior = await find();
  if (prior) {
    if (!same(prior)) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
    return { topup: prior, approvalUrl: await urlFor(prior), replayed: true };
  }
  const [row] = await db
    .insert(walletTopups)
    .values({ userId: a.userId, currency: a.currency, amountMinor: a.amountMinor, rail: railName, idempotencyKey: a.idempotencyKey })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    const won = (await find())!;
    if (!same(won)) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
    return { topup: won, approvalUrl: await urlFor(won), replayed: true };
  }
  let res;
  try {
    res = await rail.createIntent({ amount: money(a.amountMinor, a.currency), reference: `topup:${row.id}`, requestId: `topup:${row.id}`, expiresAt: new Date(Date.now() + 3 * 60 * 60 * 1000) });
  } catch (e) {
    await db.update(walletTopups).set({ state: "failed", updatedAt: new Date() }).where(eq(walletTopups.id, row.id));
    if (e instanceof RailError) throw new ApiError(e.kind === "declined" ? 402 : 502, e.kind === "declined" ? "payment_declined" : "rail_unavailable", e.message);
    throw e;
  }
  const topup = await db.transaction(async (tx) => {
    const [t] = await tx.update(walletTopups).set({ providerId: res.providerId, updatedAt: new Date() }).where(eq(walletTopups.id, row.id)).returning();
    if (res.invoice) await insertInvoice(tx, { invoice: res.invoice, amount: money(a.amountMinor, a.currency), userId: a.userId, topupId: row.id });
    return t!;
  });
  return { topup, approvalUrl: res.approvalUrl, replayed: false };
}

/** Credits the wallet for a captured top-up, exactly once (row lock plus posting keys). Run inside the caller's transaction. */
export async function creditTopup(tx: Tx, a: { topupId: string; providerPaymentId: string; amount: Money; fee: Money | null }): Promise<{ topup: TopupRow; credited: boolean }> {
  const [t] = await tx.select().from(walletTopups).where(eq(walletTopups.id, a.topupId)).for("update");
  if (!t) throw new ApiError(404, "not_found", "Top-up not found");
  if (t.state === "credited") return { topup: t, credited: false };
  await assertAccountLive(tx, t.userId);
  if (a.amount.currency !== t.currency) throw new ApiError(409, "currency_mismatch", "Captured currency differs from the top-up");
  if (a.amount.amountMinor <= 0n) throw new ApiError(409, "invalid_amount", "Captured amount must be positive");
  if (a.fee && a.fee.currency !== a.amount.currency) throw new ApiError(409, "currency_mismatch", "Fee currency differs from the capture");
  // The wallet gets what the processor actually received, so the ledger and the wallet cannot disagree.
  await postJournal(tx, topupEntry({ topupId: t.id, amount: a.amount, rail: t.rail }));
  const fee = topupFeeEntry({ topupId: t.id, fee: a.fee });
  if (fee) await postJournal(tx, fee);
  await applyWalletMove(tx, { userId: t.userId, currency: t.currency, kind: "topup", amountMinor: a.amount.amountMinor, postingKey: `topup:${t.id}:credit`, topupId: t.id, reason: "Wallet top-up" });
  const [done] = await tx.update(walletTopups).set({ state: "credited", providerPaymentId: a.providerPaymentId, updatedAt: new Date() }).where(eq(walletTopups.id, t.id)).returning();
  await recordAudit(tx, { actor: null, system: true, action: "wallet.topup_credited", entityType: "wallet_topup", entityId: t.id, after: { amountMinor: a.amount.amountMinor.toString(), currency: t.currency, providerPaymentId: a.providerPaymentId } });
  return { topup: done!, credited: true };
}

/** Asks the provider to capture the approved top-up and credits it when settled. Idempotent. */
export async function captureTopup(db: Db, rails: Rails, a: { topupId: string; userId?: string }): Promise<{ topup: TopupRow; pending: boolean }> {
  const [t] = await db.select().from(walletTopups).where(eq(walletTopups.id, a.topupId)).limit(1);
  if (!t || (a.userId && t.userId !== a.userId)) throw new ApiError(404, "not_found", "Top-up not found");
  if (t.state === "credited") return { topup: t, pending: false };
  if (t.state === "failed") throw new ApiError(409, "topup_closed", "This top-up failed");
  if (!t.providerId) throw new ApiError(409, "topup_not_ready", "Top-up has no provider id");
  await assertFakeAllowed(db, rails, t.rail, t.userId);
  if (t.amountMinor > rails.topupMax()) throw new ApiError(400, "topup_too_large", `Top-up amount exceeds the maximum of ${rails.topupMax()} minor units`);
  await assertLiveGate(db, rails.get(t.rail));
  let res;
  try {
    res = await rails.get(t.rail).capture({ providerId: t.providerId, requestId: `topup-capture:${t.id}` });
  } catch (e) {
    if (e instanceof RailError) throw new ApiError(e.kind === "declined" ? 402 : 502, e.kind === "declined" ? "payment_declined" : "rail_unavailable", e.message);
    throw e;
  }
  if (res.status === "pending") return { topup: t, pending: true };
  const out = await db.transaction((tx) => creditTopup(tx, { topupId: t.id, providerPaymentId: res.providerPaymentId, amount: res.amount, fee: res.fee }));
  return { topup: out.topup, pending: false };
}

export async function findTopupByProviderId(db: Pick<Db, "select">, rail: string, providerId: string): Promise<TopupRow | undefined> {
  const [t] = await db.select().from(walletTopups).where(and(eq(walletTopups.rail, rail as TopupRow["rail"]), eq(walletTopups.providerId, providerId))).limit(1);
  return t;
}
