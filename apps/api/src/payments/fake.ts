import { createHash, timingSafeEqual } from "node:crypto";
import { mulRatio, money, type Money } from "@snapremote/money";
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

export type FakeOp = "createIntent" | "capture" | "refund" | "getRefund";

export interface FakeRailOptions {
  /** Processor fee as basis points of the amount plus a fixed minor amount. Default 2.9% + 30. */
  feeBps?: bigint;
  feeFixedMinor?: bigint;
  /** Shared secret the fake webhook must present in x-fake-signature (FAKE_WEBHOOK_SECRET). Unset: every fake webhook is refused. */
  webhookSecret?: string;
}

function safeEqual(a: string, b: string): boolean {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}

const h = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/**
 * Deterministic in-memory rail for dev and tests. Ids are derived from the request id (and the amount is
 * encoded in the order id), so it is stateless and replays return the same ids, like a real provider.
 */
export class FakeRail implements PaymentRail {
  readonly name = "fake" as const;
  private forced = new Map<FakeOp, RailError[]>();
  readonly calls: { op: FakeOp; input: unknown }[] = [];
  /** Next refund returns "pending" instead of "completed". */
  nextRefundPending = false;
  /** Status getRefund reports per provider refund id (default "completed"). */
  readonly refundStatuses = new Map<string, RefundStatusResult["status"]>();
  /** Next capture returns "pending". */
  nextCapturePending = false;
  constructor(private opts: FakeRailOptions = {}) {}

  /** Makes the next `times` calls of `op` fail with the given error. */
  failNext(op: FakeOp, error: RailError = new RailError("declined", `fake ${op} failed`), times = 1): void {
    const q = this.forced.get(op) ?? [];
    for (let i = 0; i < times; i++) q.push(error);
    this.forced.set(op, q);
  }

  private enter(op: FakeOp, input: unknown): void {
    this.calls.push({ op, input });
    const err = this.forced.get(op)?.shift();
    if (err) throw err;
  }

  fee(amount: Money): Money {
    const bps = this.opts.feeBps ?? 290n;
    const fixed = this.opts.feeFixedMinor ?? 30n;
    const pct = mulRatio(amount, bps, 10_000n);
    return money(pct.amountMinor + fixed, amount.currency);
  }

  approvalUrlFor(providerId: string): string {
    return `https://fake-pay.invalid/approve/${providerId}`;
  }

  async createIntent(input: CreateIntentInput): Promise<CreateIntentResult> {
    this.enter("createIntent", input);
    const providerId = `FAKE-${input.amount.currency}-${input.amount.amountMinor}-${h(input.requestId)}`;
    return { providerId, approvalUrl: this.approvalUrlFor(providerId) };
  }

  async capture(input: CaptureInput): Promise<CaptureResult> {
    this.enter("capture", input);
    const m = /^FAKE-([A-Z]{3})-(\d+)-([0-9a-f]{16})$/.exec(input.providerId);
    if (!m) throw new RailError("invalid", `unknown fake order ${input.providerId}`);
    const amount = money(BigInt(m[2]!), m[1]!);
    const pending = this.nextCapturePending;
    this.nextCapturePending = false;
    return {
      status: pending ? "pending" : "completed",
      providerPaymentId: `FAKECAP-${m[3]}`,
      amount,
      fee: this.fee(amount),
      raw: { fake: true, providerId: input.providerId },
    };
  }

  async refund(input: RefundInput): Promise<RefundResult> {
    this.enter("refund", input);
    const pending = this.nextRefundPending;
    this.nextRefundPending = false;
    return { status: pending ? "pending" : "completed", providerRefundId: `FAKEREF-${h(input.requestId)}`, raw: { fake: true } };
  }

  async getRefund(providerRefundId: string): Promise<RefundStatusResult> {
    this.enter("getRefund", providerRefundId);
    return { status: this.refundStatuses.get(providerRefundId) ?? "completed", providerRefundId, raw: { fake: true } };
  }

  /** Body: { id, type: "capture_completed" | "refund_completed" | "refund_failed" | other, ... } with header x-fake-signature = secret. */
  async parseWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): Promise<WebhookEvent> {
    if (!this.opts.webhookSecret || !safeEqual(String(headers["x-fake-signature"] ?? ""), this.opts.webhookSecret)) throw new RailError("bad_signature", "bad fake signature");
    const b = JSON.parse(rawBody) as {
      id: string;
      type: string;
      providerId?: string;
      providerPaymentId?: string;
      providerRefundId?: string;
      reference?: string;
      amountMinor?: string;
      currency?: string;
      disputeId?: string;
      reason?: string;
      feeMinor?: string;
      responseDueAt?: string;
      lostMinor?: string;
    };
    const amount = money(BigInt(b.amountMinor ?? "0"), b.currency ?? "USD");
    if (b.type === "capture_completed") {
      return { kind: "capture_completed", eventId: b.id, providerId: b.providerId ?? null, providerPaymentId: b.providerPaymentId!, amount, fee: this.fee(amount), raw: b };
    }
    if (b.type === "refund_completed" || b.type === "refund_failed") {
      return { kind: b.type, eventId: b.id, providerRefundId: b.providerRefundId!, providerPaymentId: b.providerPaymentId ?? null, reference: b.reference ?? null, amount, raw: b };
    }
    if (b.type === "dispute_opened" || b.type === "dispute_updated" || b.type === "dispute_won" || b.type === "dispute_lost" || b.type === "dispute_unknown") {
      return {
        kind: "dispute_update",
        eventId: b.id,
        providerDisputeId: b.disputeId!,
        providerPaymentId: b.providerPaymentId ?? null,
        event: b.type === "dispute_opened" ? "opened" : b.type === "dispute_updated" ? "updated" : b.type === "dispute_won" ? "resolved_won" : b.type === "dispute_lost" ? "resolved_lost" : "resolved_unknown",
        lostAmount: b.lostMinor ? money(BigInt(b.lostMinor), b.currency ?? "USD") : null,
        outcomeCode: b.type.startsWith("dispute_") ? b.type : null,
        amount,
        fee: b.feeMinor ? money(BigInt(b.feeMinor), b.currency ?? "USD") : null,
        reason: b.reason ?? null,
        responseDueAt: b.responseDueAt ? new Date(b.responseDueAt) : null,
        raw: b,
      };
    }
    if (b.type === "unparsed") return { kind: "unparsed", eventId: b.id, type: b.type, reason: "event without an amount", raw: b };
    return { kind: "ignored", eventId: b.id, type: b.type };
  }
}
