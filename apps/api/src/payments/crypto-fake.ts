import { createHash } from "node:crypto";
import { signBody, type CreateInvoiceInput, type InvoiceProvider, type ProviderInvoice } from "./crypto-client.js";
import { RailError } from "./rail.js";

/** Public on purpose: the fake chain exists only in devMode and tests (like the fake card rail). */
export const FAKE_CHAIN_WEBHOOK_SECRET = "fake-chain-webhook-secret";

/**
 * In-memory fake chain provider. Simulates exact, under, over, late and expired payments. State lives in the
 * process, so a separate worker process cannot see it: use it from one process (dev server, tests).
 */
export class FakeChainProvider implements InvoiceProvider {
  readonly invoices = new Map<string, ProviderInvoice>();
  private byRequest = new Map<string, string>();
  readonly calls: { op: "create" | "get"; input: unknown }[] = [];
  private forcedGetFailures = 0;
  constructor(private opts: { hostedBase?: string; now?: () => Date } = {}) {}

  private now(): Date {
    return this.opts.now ? this.opts.now() : new Date();
  }
  failNextGet(times = 1): void {
    this.forcedGetFailures += times;
  }

  async createInvoice(i: CreateInvoiceInput): Promise<ProviderInvoice> {
    this.calls.push({ op: "create", input: i });
    const prior = this.byRequest.get(i.requestId);
    if (prior) return this.invoices.get(prior)!;
    const h = createHash("sha256").update(i.requestId).digest("hex");
    const providerId = `inv_${h.slice(0, 20)}`;
    const base = (this.opts.hostedBase ?? process.env.SHOP_BASE_URL ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:3100").replace(/\/$/, "");
    const inv: ProviderInvoice = {
      providerId,
      hostedUrl: `${base}/pay/crypto/${providerId}`,
      address: `0x${h.slice(20, 60)}`,
      asset: i.asset,
      network: i.network,
      // 1 asset unit = 1 major currency unit at par: 2 decimal minor units -> decimal string.
      assetAmount: (Number(i.amount.amountMinor) / 100).toFixed(2),
      amount: i.amount,
      expiresAt: i.expiresAt,
      status: "open",
      receivedMinor: 0n,
      lastPaymentAt: null,
    };
    this.invoices.set(providerId, inv);
    this.byRequest.set(i.requestId, providerId);
    return inv;
  }

  async getInvoice(providerId: string): Promise<ProviderInvoice> {
    this.calls.push({ op: "get", input: providerId });
    if (this.forcedGetFailures > 0) {
      this.forcedGetFailures--;
      throw new RailError("transient", "fake chain unavailable");
    }
    const inv = this.invoices.get(providerId);
    if (!inv) throw new RailError("invalid", `unknown invoice ${providerId}`);
    return { ...inv, status: inv.expiresAt <= this.now() && inv.status === "open" ? "expired" : inv.status };
  }

  /** A transfer of `minor` (in the invoice currency's minor units) arrives on chain. `at` defaults to now. */
  pay(providerId: string, minor: bigint, at: Date = this.now()): ProviderInvoice {
    const inv = this.invoices.get(providerId);
    if (!inv) throw new RailError("invalid", `unknown invoice ${providerId}`);
    inv.receivedMinor += minor;
    inv.lastPaymentAt = at;
    return inv;
  }
  payExact(providerId: string): ProviderInvoice {
    return this.pay(providerId, this.invoices.get(providerId)!.amount.amountMinor);
  }
  payUnder(providerId: string, short = 100n): ProviderInvoice {
    return this.pay(providerId, this.invoices.get(providerId)!.amount.amountMinor - short);
  }
  payOver(providerId: string, extra = 100n): ProviderInvoice {
    return this.pay(providerId, this.invoices.get(providerId)!.amount.amountMinor + extra);
  }
  /** The invoice's window closes (what a real provider does at expiresAt). */
  expire(providerId: string): ProviderInvoice {
    const inv = this.invoices.get(providerId);
    if (!inv) throw new RailError("invalid", `unknown invoice ${providerId}`);
    inv.status = "expired";
    inv.expiresAt = new Date(Math.min(inv.expiresAt.getTime(), this.now().getTime() - 1000));
    return inv;
  }
  payLate(providerId: string, minor?: bigint): ProviderInvoice {
    const inv = this.expire(providerId);
    return this.pay(providerId, minor ?? inv.amount.amountMinor, new Date(inv.expiresAt.getTime() + 60_000));
  }

  /** A signed webhook body for the invoice's current state, as the real provider would send it. */
  webhookFor(providerId: string, secret = FAKE_CHAIN_WEBHOOK_SECRET, eventId?: string): { body: string; headers: Record<string, string> } {
    const inv = this.invoices.get(providerId)!;
    const body = JSON.stringify({
      id: eventId ?? `evt_${providerId}_${inv.receivedMinor}`,
      type: "invoice.updated",
      invoiceId: providerId,
      status: inv.status,
      receivedMinor: inv.receivedMinor.toString(),
      currency: inv.amount.currency,
      lastPaymentAt: inv.lastPaymentAt?.toISOString() ?? null,
    });
    return { body, headers: { "x-crypto-signature": signBody(secret, body), "content-type": "application/json" } };
  }
}

