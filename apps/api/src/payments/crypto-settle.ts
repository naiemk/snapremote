import { and, eq, inArray, sql } from "drizzle-orm";
import { cryptoInvoices, paymentIntents, walletTopups, type Db } from "@snapremote/db";
import { money } from "@snapremote/money";
import { recordAudit, type DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { cryptoWalletCreditEntry } from "../ledger/rules.js";
import { applyWalletMove } from "../wallet/core.js";
import { creditTopup } from "../wallet/topup.js";
import type { ProviderInvoice } from "./crypto-client.js";
import { CryptoRail } from "./crypto.js";
import type { Rails } from "./rails.js";
import { refundOrphanCapture, recordCapture, type CaptureOutcome, type Tx } from "./service.js";

export type InvoiceRow = typeof cryptoInvoices.$inferSelect;
export type SettleResult = "captured" | "credited" | "replayed" | "expired" | "unknown";

/** Stores the provider's invoice next to its intent or top-up, for the status page and the poller. */
export async function insertInvoice(tx: DbExec, a: { invoice: ProviderInvoice; userId: string; intentId?: string; topupId?: string }): Promise<InvoiceRow> {
  const i = a.invoice;
  const [row] = await tx
    .insert(cryptoInvoices)
    .values({
      providerId: i.providerId,
      intentId: a.intentId ?? null,
      topupId: a.topupId ?? null,
      userId: a.userId,
      currency: i.amount.currency,
      amountMinor: i.amount.amountMinor,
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
}

/**
 * The single place crypto money is booked. Webhook, poll and status reads all land here. The invoice row is locked,
 * and `credited_minor` records what was already booked, so concurrent or repeated observations book once.
 */
export async function applyObservation(db: Db, rails: Rails | undefined, o: Observation, now = new Date()): Promise<{ result: SettleResult; orphan: CaptureOutcome | null }> {
  let orphan: CaptureOutcome | null = null;
  const result = await db.transaction(async (tx): Promise<SettleResult> => {
    const [inv] = await tx.select().from(cryptoInvoices).where(eq(cryptoInvoices.providerId, o.providerId)).for("update");
    if (!inv) return "unknown";
    const delta = o.receivedMinor - inv.creditedMinor;
    const lapsed = o.status === "expired" || inv.expiresAt <= now;
    const late = inv.state === "expired" || (delta > 0n && ((o.lastPaymentAt !== null && o.lastPaymentAt > inv.expiresAt) || (lapsed && o.lastPaymentAt === null)));
    const patch = { receivedMinor: o.receivedMinor > inv.receivedMinor ? o.receivedMinor : inv.receivedMinor, lastCheckedAt: now, updatedAt: now };

    if (delta <= 0n) {
      if (inv.state === "open" && lapsed) {
        await expireInvoice(tx, inv, now);
        return "expired";
      }
      await tx.update(cryptoInvoices).set({ lastCheckedAt: now }).where(eq(cryptoInvoices.id, inv.id));
      return "replayed";
    }

    if (late) {
      await creditWallet(tx, inv, delta, "payment after expiry");
      await tx.update(cryptoInvoices).set({ ...patch, creditedMinor: inv.creditedMinor + delta, anomaly: "late", anomalyMinor: (inv.anomalyMinor ?? 0n) + delta }).where(eq(cryptoInvoices.id, inv.id));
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
        [anomaly, anomalyMinor] = ["overpaid", (inv.anomalyMinor ?? 0n) + delta];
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
    if (inv.state === "open" || inv.state === "underpaid") {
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
  });
  // Auto-refund (to the wallet) after commit when the order could not take the capture; the reconciler retries failures.
  if (orphan && rails) await refundOrphanCapture(db, rails, orphan).catch(() => undefined);
  return { result, orphan };
}

/** Marks the invoice and its intent expired. Idempotent. */
async function expireInvoice(tx: Tx, inv: InvoiceRow, now: Date): Promise<void> {
  await tx.update(cryptoInvoices).set({ state: "expired", updatedAt: now, lastCheckedAt: now }).where(and(eq(cryptoInvoices.id, inv.id), eq(cryptoInvoices.state, inv.state)));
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
  return (await applyObservation(db, rails, { providerId: p.providerId, receivedMinor: p.receivedMinor, lastPaymentAt: p.lastPaymentAt, status: p.status })).result;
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
    .where(sql`(${cryptoInvoices.state} = 'open' or (${cryptoInvoices.state} in ('underpaid','expired') and ${cryptoInvoices.expiresAt} > now() - interval '24 hours'))`)
    .limit(opts.limit ?? 200);
  let changed = 0;
  let failed = 0;
  for (const inv of rows) {
    try {
      const r = await syncInvoice(db, rails, inv);
      if (r !== "replayed" && r !== "unknown") changed++;
    } catch (e) {
      failed++;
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
