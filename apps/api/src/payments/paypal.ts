import { fromDecimalString, toDecimalString, type Money } from "@snapremote/money";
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

export type PayPalEnv = "sandbox" | "live";
export const PAYPAL_BASE: Record<PayPalEnv, string> = {
  sandbox: "https://api-m.sandbox.paypal.com",
  live: "https://api-m.paypal.com",
};
const CHECKOUT_BASE: Record<PayPalEnv, string> = {
  sandbox: "https://www.sandbox.paypal.com",
  live: "https://www.paypal.com",
};

export interface PayPalConfig {
  clientId: string;
  clientSecret: string;
  env: PayPalEnv;
  /** Webhook id from the PayPal developer dashboard, needed for signature verification. */
  webhookId: string;
  returnUrl?: string;
  cancelUrl?: string;
  /** Injected in tests; the real fetch is the default. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PAYPAL_WON: ReadonlySet<string> = new Set(["RESOLVED_SELLER_FAVOUR", "DENIED", "CANCELED_BY_BUYER", "RESOLVED_WITH_PAYOUT"]);
const PAYPAL_LOST: ReadonlySet<string> = new Set(["RESOLVED_BUYER_FAVOUR", "ACCEPTED"]);

function mny(a: Json | undefined | null): Money | null {
  if (!a?.value || !a?.currency_code) return null;
  return fromDecimalString(String(a.value), String(a.currency_code));
}

/** PayPal Orders v2 rail: create + capture, refunds, webhook verification through verify-webhook-signature. */
export class PayPalRail implements PaymentRail {
  readonly name = "paypal" as const;
  private token: { value: string; expiresAt: number } | null = null;
  private readonly f: typeof fetch;
  private readonly base: string;

  get live(): boolean {
    return this.cfg.env === "live";
  }

  constructor(private cfg: PayPalConfig) {
    this.f = cfg.fetch ?? fetch;
    this.base = PAYPAL_BASE[cfg.env];
  }

  approvalUrlFor(providerId: string): string {
    return `${CHECKOUT_BASE[this.cfg.env]}/checkoutnow?token=${encodeURIComponent(providerId)}`;
  }

  private async raw(path: string, init: { method: string; headers?: Record<string, string>; body?: string; auth?: string }): Promise<{ status: number; body: Json }> {
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, {
        method: init.method,
        headers: { authorization: init.auth ?? `Bearer ${await this.accessToken()}`, "content-type": "application/json", ...init.headers },
        body: init.body,
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new RailError("transient", `PayPal request failed: ${(err as Error).message}`);
    }
    const text = await res.text();
    let body: Json = {};
    try {
      body = text ? (JSON.parse(text) as Json) : {};
    } catch {
      if (res.ok) throw new RailError("transient", "PayPal returned a non-JSON body");
    }
    return { status: res.status, body };
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;
    let res: Response;
    try {
      res = await this.f(`${this.base}/v1/oauth2/token`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${this.cfg.clientId}:${this.cfg.clientSecret}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new RailError("transient", `PayPal auth failed: ${(err as Error).message}`);
    }
    if (!res.ok) throw new RailError(res.status >= 500 ? "transient" : "invalid", `PayPal auth rejected (${res.status})`);
    const b = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: b.access_token, expiresAt: Date.now() + b.expires_in * 1000 };
    return b.access_token;
  }

  private fail(status: number, body: Json, what: string): never {
    const issue = (body.details as Json[] | undefined)?.[0]?.issue as string | undefined;
    const msg = `PayPal ${what} failed (${status}${issue ? ` ${issue}` : ""}): ${body.message ?? body.name ?? ""}`;
    if (status >= 500 || status === 429) throw new RailError("transient", msg, body);
    if (status === 422) throw new RailError("declined", msg, body);
    throw new RailError("invalid", msg, body);
  }

  async createIntent(i: CreateIntentInput): Promise<CreateIntentResult> {
    const experience: Json = { user_action: "PAY_NOW" };
    if (this.cfg.returnUrl) experience.return_url = this.cfg.returnUrl;
    if (this.cfg.cancelUrl) experience.cancel_url = this.cfg.cancelUrl;
    const { status, body } = await this.raw("/v2/checkout/orders", {
      method: "POST",
      headers: { "paypal-request-id": i.requestId },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          { reference_id: i.reference.slice(0, 256), custom_id: i.reference.slice(0, 127), amount: { currency_code: i.amount.currency, value: toDecimalString(i.amount) } },
        ],
        payment_source: { paypal: { experience_context: experience } },
      }),
    });
    if (status !== 200 && status !== 201) this.fail(status, body, "create order");
    const links = (body.links as Json[] | undefined) ?? [];
    const link = links.find((l) => l.rel === "payer-action") ?? links.find((l) => l.rel === "approve");
    return { providerId: String(body.id), approvalUrl: (link?.href as string | undefined) ?? this.approvalUrlFor(String(body.id)) };
  }

  private toCapture(order: Json): CaptureResult {
    const cap = (order.purchase_units as Json[] | undefined)?.[0]?.payments?.captures?.[0] as Json | undefined;
    if (!cap) throw new RailError("invalid", "PayPal order has no capture", order);
    const amount = mny(cap.amount);
    if (!amount) throw new RailError("invalid", "PayPal capture has no amount", cap);
    const st = String(cap.status);
    if (st === "DECLINED" || st === "FAILED") throw new RailError("declined", `PayPal capture ${st}`, cap);
    return {
      status: st === "COMPLETED" ? "completed" : "pending",
      providerPaymentId: String(cap.id),
      amount,
      fee: mny(cap.seller_receivable_breakdown?.paypal_fee),
      raw: order,
    };
  }

  async capture(i: CaptureInput): Promise<CaptureResult> {
    const path = `/v2/checkout/orders/${encodeURIComponent(i.providerId)}`;
    const { status, body } = await this.raw(`${path}/capture`, { method: "POST", headers: { "paypal-request-id": i.requestId }, body: "{}" });
    if (status === 200 || status === 201) return this.toCapture(body);
    const issue = (body.details as Json[] | undefined)?.[0]?.issue;
    if (status === 422 && issue === "ORDER_ALREADY_CAPTURED") {
      const got = await this.raw(path, { method: "GET" });
      if (got.status !== 200) this.fail(got.status, got.body, "get order");
      return this.toCapture(got.body);
    }
    return this.fail(status, body, "capture");
  }

  async refund(i: RefundInput): Promise<RefundResult> {
    const { status, body } = await this.raw(`/v2/payments/captures/${encodeURIComponent(i.providerPaymentId)}/refund`, {
      method: "POST",
      headers: { "paypal-request-id": i.requestId },
      body: JSON.stringify({
        amount: { currency_code: i.amount.currency, value: toDecimalString(i.amount) },
        note_to_payer: i.reason.slice(0, 255),
        custom_id: i.reference.slice(0, 127),
      }),
    });
    if (status !== 200 && status !== 201) this.fail(status, body, "refund");
    const st = String(body.status);
    if (st === "FAILED" || st === "CANCELLED") throw new RailError("declined", `PayPal refund ${st}`, body);
    return { status: st === "COMPLETED" ? "completed" : "pending", providerRefundId: String(body.id), raw: body };
  }

  async getRefund(providerRefundId: string): Promise<RefundStatusResult> {
    const { status, body } = await this.raw(`/v2/payments/refunds/${encodeURIComponent(providerRefundId)}`, { method: "GET" });
    if (status !== 200) this.fail(status, body, "get refund");
    const st = String(body.status);
    return { status: st === "COMPLETED" ? "completed" : st === "FAILED" || st === "CANCELLED" ? "failed" : "pending", providerRefundId: String(body.id ?? providerRefundId), raw: body };
  }

  async parseWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): Promise<WebhookEvent> {
    const h = (k: string) => {
      const v = headers[k];
      return Array.isArray(v) ? v[0] : v;
    };
    const need = ["paypal-transmission-id", "paypal-transmission-time", "paypal-transmission-sig", "paypal-cert-url", "paypal-auth-algo"];
    if (need.some((k) => !h(k))) throw new RailError("bad_signature", "missing PayPal signature headers");
    let event: Json;
    try {
      event = JSON.parse(rawBody) as Json;
    } catch {
      throw new RailError("bad_signature", "webhook body is not JSON");
    }
    const { status, body } = await this.raw("/v1/notifications/verify-webhook-signature", {
      method: "POST",
      // PayPal verifies the signature over the exact bytes it sent: splice the raw body in, never re-serialise it
      // (JSON.stringify would change number formatting such as 1.10 or 1e2, and unicode escapes).
      body: `{${[
        ["auth_algo", h("paypal-auth-algo")],
        ["cert_url", h("paypal-cert-url")],
        ["transmission_id", h("paypal-transmission-id")],
        ["transmission_sig", h("paypal-transmission-sig")],
        ["transmission_time", h("paypal-transmission-time")],
        ["webhook_id", this.cfg.webhookId],
      ]
        .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`)
        .join(",")},"webhook_event":${rawBody.trim()}}`,
    });
    if (status >= 500 || status === 429) throw new RailError("transient", `PayPal verify unavailable (${status})`);
    if (status !== 200 || body.verification_status !== "SUCCESS") throw new RailError("bad_signature", "PayPal webhook signature did not verify");
    return this.normalise(event);
  }

  private normalise(ev: Json): WebhookEvent {
    const eventId = String(ev.id);
    const r = (ev.resource ?? {}) as Json;
    const type = String(ev.event_type);
    if (type === "PAYMENT.CAPTURE.COMPLETED") {
      const amount = mny(r.amount);
      if (!amount) return { kind: "unparsed", eventId, type, reason: "capture event without an amount", raw: ev };
      return {
        kind: "capture_completed",
        eventId,
        providerId: (r.supplementary_data?.related_ids?.order_id as string | undefined) ?? null,
        providerPaymentId: String(r.id),
        amount,
        fee: mny(r.seller_receivable_breakdown?.paypal_fee),
        raw: ev,
      };
    }
    if (type === "PAYMENT.CAPTURE.REFUNDED" || type === "PAYMENT.REFUND.COMPLETED" || type === "PAYMENT.REFUND.FAILED" || type === "PAYMENT.REFUND.DENIED") {
      const amount = mny(r.amount);
      if (!amount) return { kind: "unparsed", eventId, type, reason: "refund event without an amount", raw: ev };
      const up = ((r.links as Json[] | undefined) ?? []).find((l) => l.rel === "up")?.href as string | undefined;
      const captureId = up ? /\/captures\/([^/?]+)/.exec(up)?.[1] ?? null : null;
      return {
        kind: type === "PAYMENT.REFUND.FAILED" || type === "PAYMENT.REFUND.DENIED" ? "refund_failed" : "refund_completed",
        eventId,
        providerRefundId: String(r.id),
        providerPaymentId: captureId,
        reference: (r.custom_id as string | undefined) ?? null,
        amount,
        raw: ev,
      };
    }
    if (type === "PAYMENT.CAPTURE.REVERSED" || type === "PAYMENT.CAPTURE.DENIED") {
      return { kind: "capture_reversed", eventId, type, providerPaymentId: String(r.id), raw: ev };
    }
    if (type === "CUSTOMER.DISPUTE.CREATED" || type === "CUSTOMER.DISPUTE.UPDATED" || type === "CUSTOMER.DISPUTE.RESOLVED") {
      const providerDisputeId = r.dispute_id ? String(r.dispute_id) : null;
      const amount = mny(r.dispute_amount);
      if (!providerDisputeId || !amount) return { kind: "unparsed", eventId, type, reason: "dispute event without an id or amount", raw: ev };
      let event: "opened" | "updated" | "resolved_won" | "resolved_lost" | "resolved_unknown" = type === "CUSTOMER.DISPUTE.CREATED" ? "opened" : "updated";
      let outcomeCode: string | null = null;
      let lostAmount: Money | null = null;
      if (type === "CUSTOMER.DISPUTE.RESOLVED") {
        const outcome = r.dispute_outcome as Json | undefined;
        outcomeCode = String(outcome?.outcome_code ?? "");
        // We keep the money: seller favour, a denied or buyer-cancelled dispute, or a payout to us. The buyer keeps it: buyer favour or we accepted.
        // Any other final code is flagged for a person, never guessed.
        event = PAYPAL_WON.has(outcomeCode) ? "resolved_won" : PAYPAL_LOST.has(outcomeCode) ? "resolved_lost" : "resolved_unknown";
        lostAmount = mny(outcome?.amount_refunded);
      }
      const txn = ((r.disputed_transactions as Json[] | undefined) ?? [])[0];
      const due = r.seller_response_due_date ? new Date(String(r.seller_response_due_date)) : null;
      return {
        kind: "dispute_update",
        eventId,
        providerDisputeId,
        providerPaymentId: txn?.seller_transaction_id ? String(txn.seller_transaction_id) : null,
        event,
        amount,
        fee: null,
        lostAmount,
        outcomeCode,
        reason: r.reason ? String(r.reason) : null,
        responseDueAt: due && !Number.isNaN(due.getTime()) ? due : null,
        raw: ev,
      };
    }
    return { kind: "ignored", eventId, type };
  }
}
