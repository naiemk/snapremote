import { createHmac, timingSafeEqual } from "node:crypto";
import { money, type Money } from "@snapremote/money";
import { RailError } from "./rail.js";

/**
 * The ONLY file that speaks HTTP to the stablecoin invoice provider ("Trustless Commerce"). We have no spec for it
 * yet, so the wire format below is our assumption; when the real spec arrives, change `HttpInvoiceProvider` and
 * `parseSignedWebhook` here and nothing else.
 */
export const CRYPTO_ASSETS = ["USDC", "USDT"] as const;
export type CryptoAsset = (typeof CRYPTO_ASSETS)[number];

export interface CreateInvoiceInput {
  amount: Money;
  asset: CryptoAsset;
  network: string;
  expiresAt: Date;
  /** Our reference, stored provider side for reconciliation. */
  reference: string;
  /** Idempotency key: the same key returns the same invoice. */
  requestId: string;
}
export interface ProviderInvoice {
  providerId: string;
  hostedUrl: string;
  address: string;
  asset: CryptoAsset;
  network: string;
  /** Amount to pay in the asset, as a decimal string. */
  assetAmount: string;
  amount: Money;
  expiresAt: Date;
  status: "open" | "expired";
  /** Total received so far, in the invoice currency's minor units (cumulative, any number of transfers). */
  receivedMinor: bigint;
  /** When the most recent transfer arrived. */
  lastPaymentAt: Date | null;
}
export interface InvoiceProvider {
  createInvoice(input: CreateInvoiceInput): Promise<ProviderInvoice>;
  getInvoice(providerId: string): Promise<ProviderInvoice>;
}

/** The provider-neutral shape every webhook is normalised to. */
export interface InvoiceObservation {
  eventId: string;
  providerId: string;
  receivedMinor: bigint;
  lastPaymentAt: Date | null;
  status: "open" | "expired";
  currency?: string | null;
}

export const SIGNATURE_HEADER = "x-crypto-signature";

export function signBody(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

function header(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const v = headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Verifies HMAC-SHA256 over the exact raw body, then normalises the event. */
export function parseSignedWebhook(secret: string, rawBody: string, headers: Record<string, string | string[] | undefined>): InvoiceObservation {
  const sig = header(headers, SIGNATURE_HEADER);
  const want = Buffer.from(signBody(secret, rawBody), "hex");
  const got = Buffer.from(sig ?? "", "hex");
  if (!sig || got.length !== want.length || !timingSafeEqual(got, want)) throw new RailError("bad_signature", "crypto webhook signature did not verify");
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    throw new RailError("invalid", "crypto webhook body is not JSON");
  }
  const providerId = body.invoiceId;
  if (typeof body.id !== "string" || typeof providerId !== "string" || typeof body.receivedMinor !== "string" || !/^\d+$/.test(body.receivedMinor)) {
    throw new RailError("invalid", "crypto webhook body is missing id, invoiceId or receivedMinor");
  }
  return {
    eventId: body.id,
    providerId,
    receivedMinor: BigInt(body.receivedMinor),
    lastPaymentAt: typeof body.lastPaymentAt === "string" ? new Date(body.lastPaymentAt) : null,
    status: body.status === "expired" ? "expired" : "open",
    currency: typeof body.currency === "string" ? body.currency : null,
  };
}

interface WireInvoice {
  id: string;
  hostedUrl: string;
  address: string;
  asset: CryptoAsset;
  network: string;
  assetAmount: string;
  amountMinor: string;
  currency: string;
  expiresAt: string;
  status: string;
  receivedMinor: string;
  lastPaymentAt?: string | null;
}

const fromWire = (w: WireInvoice): ProviderInvoice => ({
  providerId: w.id,
  hostedUrl: w.hostedUrl,
  address: w.address,
  asset: w.asset,
  network: w.network,
  assetAmount: w.assetAmount,
  amount: money(BigInt(w.amountMinor), w.currency),
  expiresAt: new Date(w.expiresAt),
  status: w.status === "expired" ? "expired" : "open",
  receivedMinor: BigInt(w.receivedMinor),
  lastPaymentAt: w.lastPaymentAt ? new Date(w.lastPaymentAt) : null,
});

export class HttpInvoiceProvider implements InvoiceProvider {
  constructor(private cfg: { baseUrl: string; apiKey: string; fetch?: typeof fetch }) {}

  private async call(method: "GET" | "POST", path: string, body?: unknown, requestId?: string): Promise<WireInvoice> {
    let res: Response;
    try {
      res = await (this.cfg.fetch ?? fetch)(`${this.cfg.baseUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.cfg.apiKey}`, "content-type": "application/json", ...(requestId ? { "idempotency-key": requestId } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new RailError("transient", `crypto provider unreachable: ${(e as Error).message}`);
    }
    if (res.status >= 500 || res.status === 429) throw new RailError("transient", `crypto provider returned ${res.status}`);
    if (!res.ok) throw new RailError(res.status === 422 ? "declined" : "invalid", `crypto provider returned ${res.status}`, await res.text().catch(() => ""));
    return (await res.json()) as WireInvoice;
  }

  async createInvoice(i: CreateInvoiceInput): Promise<ProviderInvoice> {
    const w = await this.call(
      "POST",
      "/v1/invoices",
      { amountMinor: i.amount.amountMinor.toString(), currency: i.amount.currency, asset: i.asset, network: i.network, expiresAt: i.expiresAt.toISOString(), reference: i.reference },
      i.requestId,
    );
    return fromWire(w);
  }
  async getInvoice(providerId: string): Promise<ProviderInvoice> {
    return fromWire(await this.call("GET", `/v1/invoices/${encodeURIComponent(providerId)}`));
  }
}
