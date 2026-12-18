import type { Money } from "@snapremote/money";
import type { CryptoAsset, ProviderInvoice } from "./crypto-client.js";

export type RailName = "fake" | "paypal" | "crypto";

export type RailErrorKind =
  /** The provider refused the payment or refund (card declined, over-refund, ...). Do not retry as is. */
  | "declined"
  /** Network error, timeout, 5xx, rate limit. Safe to retry with the same request id. */
  | "transient"
  /** The webhook did not verify. */
  | "bad_signature"
  /** Anything else the provider rejected (bad request, auth). */
  | "invalid";

export class RailError extends Error {
  constructor(
    readonly kind: RailErrorKind,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
  }
}

export interface CreateIntentInput {
  amount: Money;
  /** Our reference (order ref or id), stored on the provider side for reconciliation. */
  reference: string;
  /** Idempotency key for the provider call. */
  requestId: string;
  /** When the intent stops being payable (crypto invoices expire on chain). */
  expiresAt?: Date;
  /** Crypto rail only. */
  asset?: CryptoAsset;
  network?: string;
}
export interface CreateIntentResult {
  providerId: string;
  /** Where the buyer approves the payment. Null when the rail needs no redirect. */
  approvalUrl: string | null;
  /** Crypto rail only: the hosted invoice we store for the status page and the poller. */
  invoice?: ProviderInvoice;
}

export interface CaptureInput {
  providerId: string;
  requestId: string;
}
export interface CaptureResult {
  /** "pending" = the provider has not settled it yet; a webhook will confirm. */
  status: "completed" | "pending";
  providerPaymentId: string;
  amount: Money;
  /** Processor fee, when the provider reports it at capture time. */
  fee: Money | null;
  raw: unknown;
}

export interface RefundInput {
  providerPaymentId: string;
  amount: Money;
  requestId: string;
  reason: string;
  /** Our refund id; echoed back in webhooks so a refund we issued is never mistaken for an external one. */
  reference: string;
}
export interface RefundResult {
  status: "completed" | "pending";
  providerRefundId: string;
  raw: unknown;
}

export interface RefundStatusResult {
  status: "completed" | "pending" | "failed";
  providerRefundId: string;
  raw: unknown;
}

export type WebhookEvent =
  | {
      kind: "capture_completed";
      eventId: string;
      /** The provider's order/intent id, to find our payment_intent. */
      providerId: string | null;
      providerPaymentId: string;
      amount: Money;
      fee: Money | null;
      raw: unknown;
    }
  | {
      kind: "refund_completed" | "refund_failed";
      eventId: string;
      providerRefundId: string;
      providerPaymentId: string | null;
      /** Our refund id if the provider echoed it back. */
      reference: string | null;
      amount: Money;
      raw: unknown;
    }
  | {
      /** A chargeback/dispute opened, changed or resolved. Applied idempotently by the disputes service. */
      kind: "dispute_update";
      eventId: string;
      providerDisputeId: string;
      /** The capture the dispute is about, when the provider names it. */
      providerPaymentId: string | null;
      event: "opened" | "updated" | "resolved_won" | "resolved_lost" | "resolved_unknown";
      amount: Money;
      /** Part of the amount the buyer keeps (PayPal dispute_outcome.amount_refunded); null when the provider gives none. */
      lostAmount: Money | null;
      /** The provider's outcome code on a resolution, for the audit trail. */
      outcomeCode: string | null;
      fee: Money | null;
      reason: string | null;
      responseDueAt: Date | null;
      raw: unknown;
    }
  | {
      /** The provider took the money back (reversal, denial, dispute loss). Flagged for finance. */
      kind: "capture_reversed";
      eventId: string;
      type: string;
      providerPaymentId: string;
      raw: unknown;
    }
  | {
      /** A capture or refund event we could not read (e.g. no amount). Flagged for finance, never dropped silently. */
      kind: "unparsed";
      eventId: string;
      type: string;
      reason: string;
      raw: unknown;
    }
  | {
      /** Crypto rail: the invoice's received total changed (or it expired). Cumulative, so replays are harmless. */
      kind: "invoice_update";
      eventId: string;
      providerId: string;
      receivedMinor: bigint;
      lastPaymentAt: Date | null;
      status: "open" | "expired";
      currency?: string | null;
    }
  | { kind: "ignored"; eventId: string; type: string };

export interface PaymentRail {
  readonly name: RailName;
  /** True when the rail talks to a real processor with live keys; refused while the live-mode gate is closed. */
  readonly live?: boolean;
  /** Where the buyer approves an intent we already created (stable per provider id). */
  approvalUrlFor?(providerId: string): string;
  createIntent(input: CreateIntentInput): Promise<CreateIntentResult>;
  capture(input: CaptureInput): Promise<CaptureResult>;
  refund(input: RefundInput): Promise<RefundResult>;
  /** Reads a refund we already know the provider id of. Used instead of re-POSTing, which could pay out twice. */
  getRefund(providerRefundId: string): Promise<RefundStatusResult>;
  /** Verifies the signature against the exact raw body and normalises the event. Throws RailError("bad_signature") when it does not verify. */
  parseWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): Promise<WebhookEvent>;
}
