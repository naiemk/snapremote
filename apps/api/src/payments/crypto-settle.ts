import { and, eq, inArray, sql } from "drizzle-orm";
import { payOrderFromWallet } from "../wallet/service.js";
import { cryptoInvoices, orders, paymentIntents, walletTopups, type Db } from "@snapremote/db";
import { money, type Money } from "@snapremote/money";
import { recordAudit, type DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { cryptoWalletCreditEntry } from "../ledger/rules.js";
import { applyWalletMove } from "../wallet/core.js";
import { creditTopup } from "../wallet/topup.js";
import type { ProviderInvoice } from "./crypto-client.js";
import { CryptoRail } from "./crypto.js";
import type { Rails } from "./rails.js";
import { emitPaidEvent, netPaidMinor, refundOrphanCapture, recordCapture, type CaptureOutcome, type Tx } from "./service.js";

export type InvoiceRow = typeof cryptoInvoices.$inferSelect;
export type SettleResult = "captured" | "credited" | "replayed" | "expired" | "unknown" | "currency_mismatch";

/** Invoices the poller still watches (open, or settling for up to 24h): money may still arrive for them. Account erasure blocks on the same set. */
export const SETTLING_INVOICES = sql`(${cryptoInvoices.state} = 'open' or (${cryptoInvoices.anomaly} = 'shortfall_pending' and ${cryptoInvoices.updatedAt} > now() - interval '24 hours') or (${cryptoInvoices.state} in ('underpaid','expired') and ${cryptoInvoices.expiresAt} > now() - interval '24 hours'))`;

/** Received above this multiple of the invoice amount is not credited automatically: a human settles it. */
export const OVERPAY_CAP_FACTOR = 2n;

/**
 * Stores the provider's invoice next to its intent or top-up, for the status page and the poller.
 * Amount and currency are the ones WE requested (`a.amount`), never the provider's echo.
 */
export async function insertInvoice(tx: DbExec, a: { invoice: ProviderInvoice; amount: Money; userId: string; intentId?: string; topupId?: string }): Promise<InvoiceRow> {
  const i = a.invoice;
  const [row] = await tx
    .insert(cryptoInvoices)
    .values({
      providerId: i.providerId,
      intentId: a.intentId ?? null,
      topupId: a.topupId ?? null,
      userId: a.userId,
      currency: a.amount.currency,
      amountMinor: a.amount.amountMinor,
      asset: i.asset,
      network: i.network,
      address: i.address,
      hostedUrl: i.hostedUrl,
      assetAmount: i.assetAmount,
      expiresAt: i.expiresAt,
    })
    .onConflictDoNothing({ target: cryptoInvoices.providerId })
    .returning();
  if (row) return row;
  return (await tx.select().from(cryptoInvoices).where(eq(cryptoInvoices.providerId, i.providerId)).limit(1))[0]!;
}

export async function hostedUrlOf(db: DbExec, link: { intentId?: string; topupId?: string }): Promise<string | null> {
  const where = link.intentId ? eq(cryptoInvoices.intentId, link.intentId) : eq(cryptoInvoices.topupId, link.topupId!);
  const [r] = await db.select({ u: cryptoInvoices.hostedUrl }).from(cryptoInvoices).where(where).limit(1);
  return r?.u ?? null;
}

/** Cash (non-promo) credit to the buyer's wallet for crypto that does not settle an order. Journal and wallet move in one go. */
async function creditWallet(tx: Tx, inv: InvoiceRow, amountMinor: bigint, reason: string): Promise<void> {
  const key = `crypto:${inv.id}:wallet:${inv.creditedMinor}`;
  await postJournal(tx, cryptoWalletCreditEntry({ invoiceId: inv.id, seq: Number(inv.creditedMinor), amount: money(amountMinor, inv.currency), reason }));
  await applyWalletMove(tx, { userId: inv.userId, currency: inv.currency, kind: "topup", amountMinor, postingKey: key, topupId: inv.topupId, reason: `Crypto ${reason} (${inv.asset} invoice ${inv.providerId})` });
}

export interface Observation {
  providerId: string;
  receivedMinor: bigint;
  lastPaymentAt: Date | null;
  status: "open" | "expired";
  /** Currency the provider reports; a mismatch with the invoice is refused. */
  currency?: string | null;
}

/**
 * The single place crypto money is booked. Webhook, poll and status reads all land here. The invoice row is locked,
 * and `credited_minor` records what was already booked, so concurrent or repeated observations book once.
 */
export async function applyObservation(db: Db, rails: Rails | undefined, obs: Observation, now = new Date()): Promise<{ result: SettleResult; orphan: CaptureOutcome | null }> {
  // Replays are harmless: every observation carries CUMULATIVE totals, and only the difference to `credited_minor` is booked.
  let orphan: CaptureOutcome | null = null;
  let walletPay: InvoiceRow | null = null;
  let paidOut: CaptureOutcome | null = null;
  const result = await db.transaction(async (tx): Promise<SettleResult> => {
    const [inv] = await tx.select().from(cryptoInvoices).where(eq(cryptoInvoices.providerId, obs.providerId)).for("update");
    if (!inv) return "unknown";
    if (obs.currency && obs.currency !== inv.currency) {
      // Not applied, but checked: it must not stay first in the poll queue.
      await tx.update(cryptoInvoices).set({ lastCheckedAt: now }).where(eq(cryptoInvoices.id, inv.id));
      return "currency_mismatch";
    }
    if (inv.anomaly === "needs_review") {
      // Held for a human: nothing more is booked automatically.
      await tx.update(cryptoInvoices).set({ receivedMinor: obs.receivedMinor > inv.receivedMinor ? obs.receivedMinor : inv.receivedMinor, lastCheckedAt: now }).where(eq(cryptoInvoices.id, inv.id));
      return "replayed";
    }
    // A huge overpayment is booked only up to the invoice amount; the rest is held for review.
    const held = obs.receivedMinor > inv.amountMinor * OVERPAY_CAP_FACTOR;
    const eff = held ? (inv.creditedMinor > inv.amountMinor ? inv.creditedMinor : inv.amountMinor) : obs.receivedMinor;
    const o: Observation = { ...obs, receivedMinor: eff };
    let res: SettleResult;
    try {
      // A savepoint: if the account was erased meanwhile, only the credit is rolled back.
      res = await tx.transaction((sp) => book(sp as Tx, inv, o));
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "account_erased")) throw e;
      // Money arrived for an erased account. There is no suspense account in the chart, so it is not journaled: the invoice is
      // held as needs_review (never retried automatically) with the unbooked amount, and finance settles it by hand.
      const unbooked = eff - inv.creditedMinor;
      await tx.update(cryptoInvoices).set({ receivedMinor: obs.receivedMinor > inv.receivedMinor ? obs.receivedMinor : inv.receivedMinor, anomaly: "needs_review", anomalyMinor: unbooked, lastCheckedAt: now, updatedAt: now }).where(eq(cryptoInvoices.id, inv.id));
      await recordAudit(tx, { actor: null, system: true, action: "crypto.credit_refused_account_erased", entityType: "crypto_invoice", entityId: inv.id, after: { unbookedMinor: unbooked.toString(), currency: inv.currency } });
      return "replayed";
    }
    if (held) {
      const heldMinor = obs.receivedMinor - eff;
      // A shortfall that is being paid from the wallet keeps its anomaly: payShortfall pays the order, then flags the held excess (needs_review).
      const paying = (walletPay as InvoiceRow | null) !== null;
      await tx.update(cryptoInvoices).set(paying ? { receivedMinor: obs.receivedMinor } : { receivedMinor: obs.receivedMinor, anomaly: "needs_review", anomalyMinor: heldMinor }).where(eq(cryptoInvoices.id, inv.id));
      await recordAudit(tx, { actor: null, system: true, action: "crypto.overpayment_held", entityType: "crypto_invoice", entityId: inv.id, after: { receivedMinor: obs.receivedMinor.toString(), heldMinor: heldMinor.toString(), currency: inv.currency } });
    }
    return res;
  });
  async function queueShortfallPay(tx: Tx, inv: InvoiceRow): Promise<void> {
    walletPay = inv;
  }
  async function book(tx: Tx, inv: InvoiceRow, o: Observation): Promise<SettleResult> {
    const delta = o.receivedMinor - inv.creditedMinor;
    const lapsed = o.status === "expired" || inv.expiresAt <= now;
    // Lateness is the on-chain payment time when known (a payment made before expiry but confirmed after still counts).
    const late = delta > 0n && (o.lastPaymentAt !== null ? o.lastPaymentAt > inv.expiresAt : inv.state === "expired" || lapsed);
    const patch = { receivedMinor: o.receivedMinor > inv.receivedMinor ? o.receivedMinor : inv.receivedMinor, lastCheckedAt: now, updatedAt: now };

    if (delta <= 0n) {
      if (inv.state === "open" && lapsed) {
        await expireInvoice(tx, inv, now);
        return "expired";
      }
      await tx.update(cryptoInvoices).set({ lastCheckedAt: now }).where(eq(cryptoInvoices.id, inv.id));
      // A shortfall that is fully in the wallet but whose order payment has not gone through yet: try again (same key).
      if (inv.anomaly === "shortfall_pending" && inv.intentId) await queueShortfallPay(tx, inv);
      return "replayed";
    }

    if (late) {
      await creditWallet(tx, inv, delta, "payment after expiry");
      const pending = inv.anomaly === "shortfall_pending";
      // A pending shortfall keeps its updated_at: it is the clock for the 1h alert and the 24h poll bound.
      const patchNoClock = { receivedMinor: patch.receivedMinor, lastCheckedAt: patch.lastCheckedAt };
      await tx.update(cryptoInvoices).set({ ...(pending ? patchNoClock : patch), creditedMinor: inv.creditedMinor + delta, anomaly: inv.anomaly === "shortfall_pending" ? inv.anomaly : "late", anomalyMinor: inv.anomaly === "shortfall_pending" ? inv.anomalyMinor : (inv.anomalyMinor ?? 0n) + delta }).where(eq(cryptoInvoices.id, inv.id));
      if (inv.state === "open") await expireInvoice(tx, inv, now);
      await recordAudit(tx, { actor: null, system: true, action: "crypto.late_payment", entityType: "crypto_invoice", entityId: inv.id, after: { amountMinor: delta.toString(), currency: inv.currency } });
      return "credited";
    }

    // ---- wallet top-up: the wallet gets whatever arrived (first transfer via creditTopup, later ones as plain credits)
    if (inv.topupId) {
      let anomaly = inv.anomaly;
      let anomalyMinor = inv.anomalyMinor;
      if (inv.creditedMinor === 0n) {
        const [t] = await tx.select().from(walletTopups).where(eq(walletTopups.id, inv.topupId)).for("update");
        if (t && t.state === "created") {
          await creditTopup(tx, { topupId: inv.topupId, providerPaymentId: inv.providerId, amount: money(delta, inv.currency), fee: null });
        } else {
          await creditWallet(tx, inv, delta, "top-up credit");
        }
        if (o.receivedMinor < inv.amountMinor) [anomaly, anomalyMinor] = ["underpaid", inv.amountMinor - o.receivedMinor];
        else if (o.receivedMinor > inv.amountMinor) [anomaly, anomalyMinor] = ["overpaid", o.receivedMinor - inv.amountMinor];
      } else {
        await creditWallet(tx, inv, delta, "additional payment");
        if (o.receivedMinor > inv.amountMinor) [anomaly, anomalyMinor] = ["overpaid", o.receivedMinor - inv.amountMinor];
        else if (o.receivedMinor === inv.amountMinor) [anomaly, anomalyMinor] = [null, null];
      }
      await tx.update(cryptoInvoices).set({ ...patch, creditedMinor: o.receivedMinor, state: o.receivedMinor > inv.amountMinor ? "overpaid" : o.receivedMinor < inv.amountMinor ? "underpaid" : "paid", anomaly, anomalyMinor }).where(eq(cryptoInvoices.id, inv.id));
      return "credited";
    }

    // ---- order payment
    if (inv.creditedMinor === 0n && o.receivedMinor >= inv.amountMinor) {
      const out = await recordCapture(tx, {
        rail: "crypto",
        intentId: inv.intentId!,
        providerPaymentId: inv.providerId,
        amount: money(inv.amountMinor, inv.currency),
        fee: null,
        raw: { providerId: inv.providerId, receivedMinor: o.receivedMinor.toString(), asset: inv.asset, network: inv.network },
      });
      if (out.orphan) orphan = out;
      paidOut = out;
      const excess = o.receivedMinor - inv.amountMinor;
      if (excess > 0n) {
        // Posting key uses credited_minor (0 here), so the excess books once even if this is replayed.
        await creditWallet(tx, inv, excess, "overpayment");
        await tx.update(paymentIntents).set({ state: "overpaid", updatedAt: now }).where(eq(paymentIntents.id, inv.intentId!));
        await recordAudit(tx, { actor: null, system: true, action: "crypto.overpayment", entityType: "crypto_invoice", entityId: inv.id, after: { excessMinor: excess.toString(), currency: inv.currency } });
      }
      await tx.update(cryptoInvoices).set({ ...patch, creditedMinor: o.receivedMinor, state: excess > 0n ? "overpaid" : "paid", ...(excess > 0n ? { anomaly: "overpaid", anomalyMinor: excess } : {}) }).where(eq(cryptoInvoices.id, inv.id));
      return "captured";
    }
    if (inv.state === "underpaid" && inv.creditedMinor > 0n && o.receivedMinor >= inv.amountMinor) {
      // The shortfall arrived (on chain before expiry): everything received sits in the wallet as cash, so the wallet pays the order
      // after this commits. Balanced journals come from the two existing paths (crypto credit, wallet spend + capture); no double credit.
      await creditWallet(tx, inv, delta, "shortfall payment");
      // The invoice stays underpaid with anomaly shortfall_pending until the wallet payment succeeds (see payShortfall).
      await tx.update(cryptoInvoices).set({ ...patch, creditedMinor: o.receivedMinor, anomaly: "shortfall_pending", anomalyMinor: inv.amountMinor }).where(eq(cryptoInvoices.id, inv.id));
      await queueShortfallPay(tx, inv);
      await recordAudit(tx, { actor: null, system: true, action: "crypto.shortfall_paid", entityType: "crypto_invoice", entityId: inv.id, after: { receivedMinor: o.receivedMinor.toString(), currency: inv.currency } });
      return "credited";
    }
    if (inv.state === "open" || inv.state === "underpaid" || inv.state === "expired") {
      // Underpaid (or topping up an underpaid invoice): the money goes to the wallet as cash, the order stays unpaid.
      await creditWallet(tx, inv, delta, "underpayment");
      const short = inv.amountMinor - o.receivedMinor;
      await tx.update(paymentIntents).set({ state: "underpaid", updatedAt: now }).where(and(eq(paymentIntents.id, inv.intentId!), inArray(paymentIntents.state, ["created", "pending", "underpaid"])));
      await tx.update(cryptoInvoices).set({ ...patch, creditedMinor: o.receivedMinor, state: "underpaid", anomaly: "underpaid", anomalyMinor: short > 0n ? short : 0n }).where(eq(cryptoInvoices.id, inv.id));
      await recordAudit(tx, { actor: null, system: true, action: "crypto.underpayment", entityType: "crypto_invoice", entityId: inv.id, after: { receivedMinor: o.receivedMinor.toString(), shortMinor: short.toString(), currency: inv.currency } });
      return "credited";
    }
    // Paid or overpaid already and more arrived: all of it is extra, to the wallet.
    await creditWallet(tx, inv, delta, "extra payment");
    await tx.update(cryptoInvoices).set({ ...patch, creditedMinor: o.receivedMinor, state: "overpaid", anomaly: "overpaid", anomalyMinor: (inv.anomalyMinor ?? 0n) + delta }).where(eq(cryptoInvoices.id, inv.id));
    return "credited";
  }
  // Auto-refund (to the wallet) after commit when the order could not take the capture; the reconciler retries failures.
  emitPaidEvent(db, paidOut);
  if (orphan && rails) await refundOrphanCapture(db, rails, orphan).catch(() => undefined);
  const wp = walletPay as InvoiceRow | null;
  if (wp) emitPaidEvent(db, await payShortfall(db, wp).catch(() => null));
  return { result, orphan };
}

/**
 * Pays the order from the wallet after a shortfall arrived: min(invoice amount, amount still due). The wallet key is
 * `crypto:<invoiceId>`, so retries (poll, webhook) never pay twice. The anomaly is cleared only once the payment exists;
 * until then it stays `shortfall_pending` and the alert engine raises it after an hour. Failures are swallowed for the retry.
 */
async function payShortfall(db: Db, stale: InvoiceRow): Promise<{ paidEvent?: CaptureOutcome["paidEvent"] } | null> {
  let paid: { paidEvent?: CaptureOutcome["paidEvent"] } | null = null;
  // The invoice row lock spans the whole payment, so a webhook and a status-page resync never both run it.
  await db.transaction(async (tx) => {
    const [inv] = await tx.select().from(cryptoInvoices).where(eq(cryptoInvoices.id, stale.id)).for("update");
    if (!inv || inv.anomaly !== "shortfall_pending" || !inv.intentId) return;
    const [it] = await tx.select({ orderId: paymentIntents.orderId }).from(paymentIntents).where(eq(paymentIntents.id, inv.intentId)).limit(1);
    if (!it) return;
    const key = `wallet:${it.orderId}:crypto:${inv.id}`;
    const [prior] = await tx.select({ id: paymentIntents.id }).from(paymentIntents).where(eq(paymentIntents.idempotencyKey, key)).limit(1);
    if (!prior) {
      const [order] = await tx.select({ total: orders.totalMinor, state: orders.state }).from(orders).where(eq(orders.id, it.orderId)).limit(1);
      if (!order) return;
      const due = order.total - (await netPaidMinor(tx, it.orderId));
      // The order cannot take the money any more (cancelled, shipped, paid otherwise): it stays in the wallet, terminally.
      if ((order.state !== "draft" && order.state !== "awaiting_payment") || due <= 0n) return resolveShortfall(tx, inv, true);
      const amountMinor = inv.amountMinor < due ? inv.amountMinor : due;
      try {
        // A nested transaction (savepoint): a refusal rolls back only the payment attempt.
        paid = await payOrderFromWallet(tx as unknown as Db, { userId: inv.userId, orderId: it.orderId, amountMinor, idempotencyKey: `crypto:${inv.id}` });
      } catch (e) {
        // A refusal (wallet short, order moved on) is final: never spend a later top-up on this old order. Anything else is retried.
        if (e instanceof ApiError) return resolveShortfall(tx, inv, true);
        throw e;
      }
    }
    await resolveShortfall(tx, inv, false);
  });
  return paid;
}

/**
 * Resolves a shortfall_pending invoice (the caller holds its row lock), so the excess is computed from what is credited now.
 * `toWallet`: the order was not paid; the shortfall stays in the wallet (terminal anomaly credited_to_wallet, alerted by the engine).
 * An amount received above the auto-credit cap (received > credited) is held for review on either path (needs_review).
 * An existing `wallet:<order>:crypto:<inv>` intent means the order was paid, so callers pass toWallet=false.
 */
async function resolveShortfall(tx: Tx, inv: InvoiceRow, toWallet: boolean): Promise<void> {
  const excess = inv.creditedMinor > inv.amountMinor ? inv.creditedMinor - inv.amountMinor : 0n;
  const held = inv.receivedMinor > inv.creditedMinor ? inv.receivedMinor - inv.creditedMinor : 0n;
  const state = excess > 0n ? "overpaid" : "paid";
  const set =
    held > 0n
      ? { state, anomaly: "needs_review", anomalyMinor: held }
      : toWallet
        ? { state, anomaly: "credited_to_wallet", anomalyMinor: inv.creditedMinor }
        : { state, anomaly: excess > 0n ? "overpaid" : null, anomalyMinor: excess > 0n ? excess : null };
  await tx.update(cryptoInvoices).set({ ...set, updatedAt: new Date() }).where(eq(cryptoInvoices.id, inv.id));
  if (toWallet) await recordAudit(tx, { actor: null, system: true, action: "crypto.shortfall_credited_to_wallet", entityType: "crypto_invoice", entityId: inv.id, after: { creditedMinor: inv.creditedMinor.toString(), heldMinor: held.toString(), currency: inv.currency } });
}

/** Marks the invoice and its intent expired. Idempotent. */
async function expireInvoice(tx: Tx, inv: InvoiceRow, now: Date): Promise<void> {
  await tx.update(cryptoInvoices).set({ state: "expired", updatedAt: now, lastCheckedAt: now, expiresAt: sql`least(${cryptoInvoices.expiresAt}, ${now.toISOString()}::timestamptz)` }).where(and(eq(cryptoInvoices.id, inv.id), eq(cryptoInvoices.state, inv.state)));
  if (inv.intentId) {
    await tx.update(paymentIntents).set({ state: "expired", updatedAt: now }).where(and(eq(paymentIntents.id, inv.intentId), inArray(paymentIntents.state, ["created", "pending"])));
  }
  if (inv.topupId) {
    await tx.update(walletTopups).set({ state: "failed", updatedAt: now }).where(and(eq(walletTopups.id, inv.topupId), eq(walletTopups.state, "created")));
  }
}

/** Reads the provider and applies what it reports. Used by the status page and the poller. */
export async function syncInvoice(db: Db, rails: Rails, inv: InvoiceRow): Promise<SettleResult> {
  if (!rails.has("crypto")) return "unknown";
  const rail = rails.get("crypto") as CryptoRail;
  const p = await rail.getInvoice(inv.providerId);
  return (await applyObservation(db, rails, { providerId: p.providerId, receivedMinor: p.receivedMinor, lastPaymentAt: p.lastPaymentAt, status: p.status, currency: p.amount.currency })).result;
}

/**
 * Pg-boss job: the fallback for a missed webhook. Checks every open invoice, plus recently expired or underpaid ones
 * (a late transfer still lands in the wallet). A provider error on one invoice never stops the rest.
 */
export async function pollOpenInvoices(db: Db, rails: Rails, opts: { limit?: number; log?: { warn: (o: object, m: string) => void } } = {}): Promise<{ checked: number; changed: number; failed: number }> {
  if (!rails.has("crypto")) return { checked: 0, changed: 0, failed: 0 };
  const rows = await db
    .select()
    .from(cryptoInvoices)
    .where(SETTLING_INVOICES)
    .orderBy(sql`${cryptoInvoices.lastCheckedAt} asc nulls first`)
    .limit(opts.limit ?? 200);
  let changed = 0;
  let failed = 0;
  for (const inv of rows) {
    try {
      const r = await syncInvoice(db, rails, inv);
      if (r !== "replayed" && r !== "unknown" && r !== "currency_mismatch") changed++;
    } catch (e) {
      failed++;
      await db.update(cryptoInvoices).set({ lastCheckedAt: new Date() }).where(eq(cryptoInvoices.id, inv.id)).catch(() => undefined);
      opts.log?.warn({ invoice: inv.id, err: (e as Error).message }, "crypto: poll failed for an invoice");
    }
  }
  return { checked: rows.length, changed, failed };
}

export async function getInvoiceFor(db: Db, link: { id: string }): Promise<InvoiceRow> {
  const [inv] = await db.select().from(cryptoInvoices).where(eq(cryptoInvoices.id, link.id)).limit(1);
  if (!inv) throw new ApiError(404, "not_found", "Invoice not found");
  return inv;
}
