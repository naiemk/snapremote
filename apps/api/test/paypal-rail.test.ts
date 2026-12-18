import { money } from "@snapremote/money";
import { describe, expect, it } from "vitest";
import { PayPalRail } from "../src/payments/paypal.js";
import { RailError } from "../src/payments/rail.js";
import { railsFromEnv } from "../src/payments/rails.js";
import { captureEntry, feeEntry, isBalanced, refundEntry } from "../src/ledger/rules.js";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}
/** A scripted fetch: matches on "METHOD path" and records every call. The network is never touched. */
function mockFetch(routes: Record<string, { status?: number; body: unknown } | ((c: Call) => { status?: number; body: unknown })>) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const call: Call = { url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : init.body };
    calls.push(call);
    const key = `${call.method} ${u.pathname}`;
    const r = routes[key];
    if (!r) throw new Error(`unexpected request ${key}`);
    const { status = 200, body } = typeof r === "function" ? r(call) : r;
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const token = { "POST /v1/oauth2/token": { body: { access_token: "tok", expires_in: 3600 } } };
const mk = (fetchImpl: typeof fetch, env: "sandbox" | "live" = "sandbox") =>
  new PayPalRail({ clientId: "id", clientSecret: "sec", webhookId: "WH-1", env, fetch: fetchImpl });

describe("PayPal rail (mocked HTTP)", () => {
  it("creates an order on the sandbox or live host by PAYPAL_ENV", async () => {
    const order = { body: { id: "5O190127TN364715T", links: [{ rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T" }] } };
    const s = mockFetch({ ...token, "POST /v2/checkout/orders": order });
    const res = await mk(s.f).createIntent({ amount: money(12050, "USD"), reference: "SR-1", requestId: "req-1" });
    expect(res).toEqual({ providerId: "5O190127TN364715T", approvalUrl: "https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T" });
    const create = s.calls.find((c) => c.url.endsWith("/v2/checkout/orders"))!;
    expect(create.url.startsWith("https://api-m.sandbox.paypal.com/")).toBe(true);
    expect(create.headers["paypal-request-id"]).toBe("req-1");
    expect((create.body as { purchase_units: { amount: unknown }[] }).purchase_units[0]!.amount).toEqual({ currency_code: "USD", value: "120.50" });

    const l = mockFetch({ ...token, "POST /v2/checkout/orders": order });
    await mk(l.f, "live").createIntent({ amount: money(100, "USD"), reference: "x", requestId: "r" });
    expect(l.calls.every((c) => c.url.startsWith("https://api-m.paypal.com/"))).toBe(true);
  });

  const captured = (status = "COMPLETED") => ({
    body: { id: "O1", purchase_units: [{ payments: { captures: [{ id: "CAP1", status, amount: { currency_code: "USD", value: "10.00" }, seller_receivable_breakdown: { paypal_fee: { currency_code: "USD", value: "0.59" } } }] } }] },
  });

  it("captures and reads the amount and fee as exact minor units", async () => {
    const s = mockFetch({ ...token, "POST /v2/checkout/orders/O1/capture": captured() });
    const r = await mk(s.f).capture({ providerId: "O1", requestId: "c1" });
    expect(r.status).toBe("completed");
    expect(r.providerPaymentId).toBe("CAP1");
    expect(r.amount).toEqual(money(1000, "USD"));
    expect(r.fee).toEqual(money(59, "USD"));
  });

  it("treats ORDER_ALREADY_CAPTURED as a replay and reads the order back", async () => {
    const s = mockFetch({
      ...token,
      "POST /v2/checkout/orders/O1/capture": { status: 422, body: { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] } },
      "GET /v2/checkout/orders/O1": captured(),
    });
    expect((await mk(s.f).capture({ providerId: "O1", requestId: "c1" })).providerPaymentId).toBe("CAP1");
  });

  it("maps a declined instrument and a 5xx to different error kinds", async () => {
    const declined = mockFetch({ ...token, "POST /v2/checkout/orders/O1/capture": { status: 422, body: { details: [{ issue: "INSTRUMENT_DECLINED" }] } } });
    await expect(mk(declined.f).capture({ providerId: "O1", requestId: "c" })).rejects.toMatchObject({ kind: "declined" });
    const down = mockFetch({ ...token, "POST /v2/checkout/orders/O1/capture": { status: 503, body: {} } });
    await expect(mk(down.f).capture({ providerId: "O1", requestId: "c" })).rejects.toMatchObject({ kind: "transient" });
  });

  it("refunds a capture and echoes our reference", async () => {
    const s = mockFetch({ ...token, "POST /v2/payments/captures/CAP1/refund": { status: 201, body: { id: "REF1", status: "COMPLETED" } } });
    const r = await mk(s.f).refund({ providerPaymentId: "CAP1", amount: money(250, "USD"), requestId: "k", reason: "damaged", reference: "refund-uuid" });
    expect(r).toMatchObject({ status: "completed", providerRefundId: "REF1" });
    expect((await import("../src/payments/service.js")).refundRequestId("pay-1", "k")).toMatch(/^[0-9a-f]{64}$/);
    const body = s.calls.at(-1)!.body as { amount: unknown; custom_id: string };
    expect(body.amount).toEqual({ currency_code: "USD", value: "2.50" });
    expect(body.custom_id).toBe("refund-uuid");
  });

  const hdrs = { "paypal-transmission-id": "t", "paypal-transmission-time": "now", "paypal-transmission-sig": "sig", "paypal-cert-url": "https://api.paypal.com/cert", "paypal-auth-algo": "SHA256withRSA" };
  const evt = { id: "WH-EVT-1", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP1", amount: { currency_code: "USD", value: "10.00" }, supplementary_data: { related_ids: { order_id: "O1" } } } };

  it("verifies the webhook signature through the PayPal API with the raw event", async () => {
    const s = mockFetch({ ...token, "POST /v1/notifications/verify-webhook-signature": { body: { verification_status: "SUCCESS" } } });
    const ev = await mk(s.f).parseWebhook(JSON.stringify(evt), hdrs);
    expect(ev).toMatchObject({ kind: "capture_completed", providerId: "O1", providerPaymentId: "CAP1", eventId: "WH-EVT-1" });
    const v = s.calls.at(-1)!.body as Record<string, unknown>;
    expect(v).toMatchObject({ webhook_id: "WH-1", transmission_sig: "sig", webhook_event: evt });
  });

  it("sends the raw body text to the verify call, byte for byte", async () => {
    const raw = '{ "id":"WH-EVT-9","event_type":"PAYMENT.CAPTURE.COMPLETED", "resource":{"id":"CAP9","amount":{"currency_code":"USD","value":"1.10"},"big":1e2,"n":12345678901234567890,"note":"caf\\u00e9 \u00e9 \ud83d\ude00"} }';
    let sent = "";
    const f = (async (url: string, init: RequestInit) => {
      if (url.endsWith("/oauth2/token")) return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }));
      sent = String(init.body);
      return new Response(JSON.stringify({ verification_status: "SUCCESS" }));
    }) as unknown as typeof fetch;
    await mk(f).parseWebhook(raw, hdrs);
    expect(sent).toContain(`"webhook_event":${raw.trim()}`);
  });

  it("maps CAPTURE.REVERSED and DENIED to capture_reversed", async () => {
    for (const t of ["PAYMENT.CAPTURE.REVERSED", "PAYMENT.CAPTURE.DENIED"]) {
      const e = { id: "E-" + t, event_type: t, resource: { id: "CAP1" } };
      const s = mockFetch({ ...token, "POST /v1/notifications/verify-webhook-signature": { body: { verification_status: "SUCCESS" } } });
      expect(await mk(s.f).parseWebhook(JSON.stringify(e), hdrs)).toMatchObject({ kind: "capture_reversed", providerPaymentId: "CAP1" });
    }
  });

  it("maps every dispute outcome code: ours to keep, theirs to lose, unknown flagged", async () => {
    const cases: [string, string][] = [
      ["RESOLVED_SELLER_FAVOUR", "resolved_won"], ["DENIED", "resolved_won"], ["CANCELED_BY_BUYER", "resolved_won"], ["RESOLVED_WITH_PAYOUT", "resolved_won"],
      ["RESOLVED_BUYER_FAVOUR", "resolved_lost"], ["ACCEPTED", "resolved_lost"], ["SOMETHING_NEW", "resolved_unknown"], ["", "resolved_unknown"],
    ];
    for (const [code, event] of cases) {
      const e = { id: "E-D-" + code, event_type: "CUSTOMER.DISPUTE.RESOLVED", resource: { dispute_id: "PP-D-1", dispute_amount: { currency_code: "USD", value: "10.00" }, dispute_outcome: { outcome_code: code }, disputed_transactions: [{ seller_transaction_id: "CAP1" }] } };
      const s = mockFetch({ ...token, "POST /v1/notifications/verify-webhook-signature": { body: { verification_status: "SUCCESS" } } });
      expect(await mk(s.f).parseWebhook(JSON.stringify(e), hdrs), code).toMatchObject({ kind: "dispute_update", event, outcomeCode: code });
    }
  });

  it("parses the partial amount refunded on a resolved dispute", async () => {
    const e = { id: "E-D-P", event_type: "CUSTOMER.DISPUTE.RESOLVED", resource: { dispute_id: "PP-D-2", dispute_amount: { currency_code: "USD", value: "10.00" }, dispute_outcome: { outcome_code: "RESOLVED_BUYER_FAVOUR", amount_refunded: { currency_code: "USD", value: "4.00" } } } };
    const s = mockFetch({ ...token, "POST /v1/notifications/verify-webhook-signature": { body: { verification_status: "SUCCESS" } } });
    const r = await mk(s.f).parseWebhook(JSON.stringify(e), hdrs);
    expect(r).toMatchObject({ kind: "dispute_update", event: "resolved_lost" });
    expect((r as unknown as { lostAmount: { amountMinor: bigint } }).lostAmount.amountMinor).toBe(400n);
  });

  it("rejects a webhook that does not verify, or lacks the signature headers", async () => {
    const s = mockFetch({ ...token, "POST /v1/notifications/verify-webhook-signature": { body: { verification_status: "FAILURE" } } });
    await expect(mk(s.f).parseWebhook(JSON.stringify(evt), hdrs)).rejects.toMatchObject({ kind: "bad_signature" });
    await expect(mk(s.f).parseWebhook(JSON.stringify(evt), {})).rejects.toBeInstanceOf(RailError);
  });

  it("normalises a refund event and its capture id", async () => {
    const refundEvt = { id: "E2", event_type: "PAYMENT.CAPTURE.REFUNDED", resource: { id: "REF9", custom_id: "our-id", amount: { currency_code: "USD", value: "1.00" }, links: [{ rel: "up", href: "https://api.paypal.com/v2/payments/captures/CAP1" }] } };
    const s = mockFetch({ ...token, "POST /v1/notifications/verify-webhook-signature": { body: { verification_status: "SUCCESS" } } });
    expect(await mk(s.f).parseWebhook(JSON.stringify(refundEvt), hdrs)).toMatchObject({ kind: "refund_completed", providerRefundId: "REF9", providerPaymentId: "CAP1", reference: "our-id" });
  });
});

describe("rail selection", () => {
  it("defaults to the fake rail without PAYPAL_CLIENT_ID and to PayPal with it", () => {
    expect(() => railsFromEnv({})).toThrow(/PAYPAL_CLIENT_ID/);
    expect(railsFromEnv({}, { allowFake: true }).defaultRail).toBe("fake");
    expect(railsFromEnv({ PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", PAYPAL_WEBHOOK_ID: "c" } as NodeJS.ProcessEnv).defaultRail).toBe("paypal");
    expect(() => railsFromEnv({ PAYPAL_CLIENT_ID: "a" } as NodeJS.ProcessEnv)).toThrow();
  });
});

describe("ledger posting rules", () => {
  it("builds balanced entries with the documented accounts", () => {
    const cap = captureEntry({ paymentId: "p", amount: money(1000, "USD") });
    expect(cap.lines).toEqual([{ account: "1005", debit: 1000n }, { account: "2010", credit: 1000n }]);
    const fee = feeEntry({ paymentId: "p", fee: money(59, "USD") })!;
    expect(fee.lines).toEqual([{ account: "6010", debit: 59n }, { account: "1005", credit: 59n }]);
    expect(feeEntry({ paymentId: "p", fee: money(0, "USD") })).toBeNull();
    const pre = refundEntry({ refundId: "r", amount: money(5, "USD"), afterDelivery: false });
    const post = refundEntry({ refundId: "r2", amount: money(5, "USD"), afterDelivery: true });
    expect(pre.lines[0]!.account).toBe("2010");
    expect(post.lines[0]!.account).toBe("4200");
    for (const e of [cap, fee, pre, post]) expect(isBalanced(e.lines)).toBe(true);
    expect(isBalanced([{ account: "1005", debit: 5n }, { account: "2010", credit: 4n }])).toBe(false);
  });
});
