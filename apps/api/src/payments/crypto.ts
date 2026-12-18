import {
  RailError,
  type CaptureInput,
  type CaptureResult,
  type CreateIntentInput,
  type CreateIntentResult,
  type PaymentRail,
  type RefundInput,
  type RefundResult,
  type RefundStatusResult,
  type WebhookEvent,
} from "./rail.js";
import { parseSignedWebhook, type InvoiceProvider, type ProviderInvoice } from "./crypto-client.js";

export const CRYPTO_INVOICE_TTL_MS = 3 * 60 * 60 * 1000;

/**
 * Stablecoin hosted invoice. Settlement is driven by observations (webhook, poll, status read), see crypto-settle.ts:
 * the buyer never "approves" anything, and there is nothing to capture or to refund on chain.
 */
export class CryptoRail implements PaymentRail {
  readonly name = "crypto" as const;
  constructor(
    readonly provider: InvoiceProvider,
    private cfg: { webhookSecret: string; defaultAsset?: "USDC" | "USDT"; defaultNetwork?: string; fake?: boolean },
  ) {}
  /** True when the built-in fake chain is behind this rail (dev and tests only). */
  get live(): boolean {
    return !this.cfg.fake;
  }

  get isFake(): boolean {
    return Boolean(this.cfg.fake);
  }

  async createIntent(input: CreateIntentInput): Promise<CreateIntentResult> {
    const invoice = await this.provider.createInvoice({
      amount: input.amount,
      asset: input.asset ?? this.cfg.defaultAsset ?? "USDC",
      network: input.network ?? this.cfg.defaultNetwork ?? "polygon",
      expiresAt: input.expiresAt ?? new Date(Date.now() + CRYPTO_INVOICE_TTL_MS),
      reference: input.reference,
      requestId: input.requestId,
    });
    // The provider never sets our amounts: what comes back must be what we asked for.
    if (invoice.amount.amountMinor !== input.amount.amountMinor || invoice.amount.currency !== input.amount.currency) {
      throw new RailError("invalid", "crypto provider returned an invoice whose amount or currency differs from the request");
    }
    return { providerId: invoice.providerId, approvalUrl: invoice.hostedUrl, invoice };
  }

  async getInvoice(providerId: string): Promise<ProviderInvoice> {
    return this.provider.getInvoice(providerId);
  }

  /** Nothing to capture: the invoice settles when funds arrive. "pending" tells the caller to wait for the webhook or poll. */
  async capture(_input: CaptureInput): Promise<CaptureResult> {
    throw new RailError("invalid", "crypto invoices settle when funds arrive; there is no capture call");
  }
  async refund(_input: RefundInput): Promise<RefundResult> {
    throw new RailError("invalid", "crypto payments are refunded to the wallet only");
  }
  async getRefund(): Promise<RefundStatusResult> {
    throw new RailError("invalid", "crypto payments are refunded to the wallet only");
  }

  async parseWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): Promise<WebhookEvent> {
    const o = parseSignedWebhook(this.cfg.webhookSecret, rawBody, headers);
    return { kind: "invoice_update", eventId: o.eventId, providerId: o.providerId, receivedMinor: o.receivedMinor, lastPaymentAt: o.lastPaymentAt, status: o.status, currency: o.currency ?? null };
  }
}
