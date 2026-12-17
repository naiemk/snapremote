import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, orders, payments, refunds, runMigrations, users } from "@snapremote/db";
import { and, eq, sql } from "drizzle-orm";
import fc from "fast-check";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { RailError } from "../src/payments/rail.js";
import { Rails } from "../src/payments/rails.js";
import { capturePayment, createPaymentIntent, refundPayment } from "../src/payments/service.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping payments tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

const available = Boolean(container ?? externalUrl);
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

describe.skipIf(!available)("payments, refunds and ledger posting", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let fake: FakeRail;
  let rails: Rails;
  let userId: string;
  let seq = 0;

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    fake = new FakeRail();
    rails = new Rails([fake], "fake");
    app = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: true, rateLimit: false, rails });
    const [u] = await db.insert(users).values({ email: "payer@example.com" }).returning();
    userId = u!.id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  async function mkOrder(total: number) {
    const [o] = await db
      .insert(orders)
      .values({ ref: `SR-T-${Date.now()}-${++seq}`, userId, currency: "USD", subtotalMinor: BigInt(total), totalMinor: BigInt(total) })
      .returning();
    return o!;
  }
  async function paid(total: number) {
    const o = await mkOrder(total);
    const { intent } = await createPaymentIntent(db, rails, { orderId: o.id });
    const cap = await capturePayment(db, rails, { intentId: intent.id });
    return { order: o, intent, payment: cap.payment! };
  }
  async function entriesFor(prefix: string) {
    const r = await db.execute(sql`
      select e.posting_key, a.code, l.debit_minor::text as d, l.credit_minor::text as c
      from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
      where e.posting_key like ${prefix + "%"} order by e.posting_key, a.code`);
    return r.rows as { posting_key: string; code: string; d: string; c: string }[];
  }
  async function entryCount() {
    return Number(((await db.execute(sql`select count(*)::int as n from journal_entries`)).rows[0] as { n: number }).n);
  }
  const webhook = (body: object, sig = "fake-secret") =>
    app.inject({ method: "POST", url: "/v1/webhooks/fake", headers: { "content-type": "application/json", "x-fake-signature": sig }, payload: JSON.stringify(body) });
  async function token(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return t.token;
  }

  it("capture marks the order paid and posts balanced entries: Dr 1005 / Cr 2010, fee Dr 6010 / Cr 1005", async () => {
    const { order, payment } = await paid(10_000);
    expect(payment.amountMinor).toBe(10_000n);
    const [o] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(o!.state).toBe("paid");
    expect(o!.paidAt).not.toBeNull();
    const rows = await entriesFor(`payment:${payment.id}:`);
    expect(rows).toEqual([
      { posting_key: `payment:${payment.id}:capture`, code: "1005", d: "10000", c: "0" },
      { posting_key: `payment:${payment.id}:capture`, code: "2010", d: "0", c: "10000" },
      { posting_key: `payment:${payment.id}:fee`, code: "1005", d: "0", c: "320" },
      { posting_key: `payment:${payment.id}:fee`, code: "6010", d: "320", c: "0" },
    ]);
  });

  it("double capture, webhook replay and intent re-creation are no-ops", async () => {
    const { intent, payment } = await paid(5_000);
    const before = await entryCount();
    const again = await capturePayment(db, rails, { intentId: intent.id });
    expect(again.replayed).toBe(true);
    expect(again.payment!.id).toBe(payment.id);
    const ev = { id: "evt-1", type: "capture_completed", providerId: intent.providerId, providerPaymentId: payment.providerPaymentId, amountMinor: "5000", currency: "USD" };
    for (let i = 0; i < 2; i++) {
      const res = await webhook(ev);
      expect(res.statusCode).toBe(200);
      expect(res.json().result).toBe("replayed");
    }
    expect(await entryCount()).toBe(before);
    expect(await db.select().from(payments).where(eq(payments.intentId, intent.id))).toHaveLength(1);
  });

  it("a capture webhook alone (buyer closed the tab) records the payment once", async () => {
    const o = await mkOrder(7_000);
    const { intent } = await createPaymentIntent(db, rails, { orderId: o.id });
    const ev = { id: "evt-2", type: "capture_completed", providerId: intent.providerId, providerPaymentId: "FAKECAP-webhookonly1", amountMinor: "7000", currency: "USD" };
    expect((await webhook(ev)).json().result).toBe("captured");
    expect((await webhook(ev)).json().result).toBe("replayed");
    const [after] = await db.select().from(orders).where(eq(orders.id, o.id));
    expect(after!.state).toBe("paid");
  });

  it("rejects a webhook with a bad signature and ignores unknown intents", async () => {
    expect((await webhook({ id: "x", type: "capture_completed" }, "nope")).statusCode).toBe(400);
    const ev = { id: "evt-3", type: "capture_completed", providerId: "FAKE-USD-1-unknown", providerPaymentId: "CAPX", amountMinor: "1", currency: "USD" };
    expect((await webhook(ev)).json().result).toBe("ignored");
  });

  it("an underpayment is recorded but does not mark the order paid", async () => {
    const o = await mkOrder(9_000);
    const { intent } = await createPaymentIntent(db, rails, { orderId: o.id });
    const ev = { id: "evt-4", type: "capture_completed", providerId: intent.providerId, providerPaymentId: "FAKECAP-under00001", amountMinor: "8000", currency: "USD" };
    expect((await webhook(ev)).json().result).toBe("captured");
    const [after] = await db.select().from(orders).where(eq(orders.id, o.id));
    expect(after!.state).toBe("awaiting_payment");
  });

  it("refund cap, partial refunds and idempotent replay", async () => {
    const { order, payment } = await paid(10_000);
    const r1 = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 4_000n, reason: "partial", idempotencyKey: "key-aaaaaaaa" });
    expect(r1.replayed).toBe(false);
    expect(r1.refund.state).toBe("succeeded");
    let [o] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(o!.state).toBe("partially_refunded");

    const replay = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 4_000n, reason: "partial", idempotencyKey: "key-aaaaaaaa" });
    expect(replay.replayed).toBe(true);
    expect(replay.refund.id).toBe(r1.refund.id);
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 1_000n, reason: "x", idempotencyKey: "key-aaaaaaaa" })).rejects.toMatchObject({ code: "idempotency_conflict" });

    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 6_001n, reason: "too much", idempotencyKey: "key-bbbbbbbb" })).rejects.toMatchObject({ status: 409, code: "refund_exceeds_payment" });
    const r2 = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 6_000n, reason: "rest", idempotencyKey: "key-cccccccc" });
    expect(r2.refund.state).toBe("succeeded");
    [o] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(o!.state).toBe("refunded");
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 1n, reason: "over", idempotencyKey: "key-dddddddd" })).rejects.toMatchObject({ code: "refund_exceeds_payment" });

    const rows = await entriesFor(`refund:${r1.refund.id}:`);
    expect(rows).toEqual([
      { posting_key: `refund:${r1.refund.id}:payout`, code: "1005", d: "0", c: "4000" },
      { posting_key: `refund:${r1.refund.id}:payout`, code: "2010", d: "4000", c: "0" },
    ]);
  });

  it("the DB cap backstops the service check", async () => {
    const { payment } = await paid(1_000);
    await expect(
      db.insert(refunds).values({ paymentId: payment.id, orderId: payment.orderId, rail: "fake", amountMinor: 1_001n, currency: "USD", reason: "raw", idempotencyKey: "raw-1" }),
    ).rejects.toThrow();
  });

  it("a refund after delivery debits 4200 (refunds & credits) instead of deferred revenue", async () => {
    const { order, payment } = await paid(2_000);
    await db.update(orders).set({ state: "completed" }).where(eq(orders.id, order.id));
    const r = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 500n, reason: "late delivery", idempotencyKey: "key-late0001" });
    const rows = await entriesFor(`refund:${r.refund.id}:`);
    expect(rows.map((x) => x.code)).toEqual(["1005", "4200"]);
  });

  it("a failed rail leaves no refund row and no ledger rows", async () => {
    const { payment } = await paid(3_000);
    const before = await entryCount();
    fake.failNext("refund", new RailError("transient", "PayPal down"));
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 1_000n, reason: "rail fails", idempotencyKey: "key-fail0001" })).rejects.toMatchObject({ status: 502 });
    expect(await entryCount()).toBe(before);
    expect(await db.select().from(refunds).where(eq(refunds.paymentId, payment.id))).toHaveLength(0);
    // and the same key can be retried afterwards
    const ok = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 1_000n, reason: "rail fails", idempotencyKey: "key-fail0001" });
    expect(ok.refund.state).toBe("succeeded");
  });

  it("a declined capture leaves no payment, no ledger rows and a paid-able order", async () => {
    const o = await mkOrder(4_000);
    const { intent } = await createPaymentIntent(db, rails, { orderId: o.id });
    const before = await entryCount();
    fake.failNext("capture", new RailError("declined", "card declined"));
    await expect(capturePayment(db, rails, { intentId: intent.id })).rejects.toMatchObject({ status: 402 });
    expect(await entryCount()).toBe(before);
    expect(await db.select().from(payments).where(eq(payments.orderId, o.id))).toHaveLength(0);
    expect((await capturePayment(db, rails, { intentId: intent.id })).payment).not.toBeNull();
  });

  it("a pending refund settles through its webhook, once", async () => {
    const { payment } = await paid(6_000);
    fake.nextRefundPending = true;
    const r = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 2_000n, reason: "pending one", idempotencyKey: "key-pend0001" });
    expect(r.refund.state).toBe("pending");
    expect(await entriesFor(`refund:${r.refund.id}:`)).toHaveLength(0);
    const ev = { id: "evt-5", type: "refund_completed", providerRefundId: r.refund.providerRefundId, providerPaymentId: payment.providerPaymentId, reference: r.refund.id, amountMinor: "2000", currency: "USD" };
    expect((await webhook(ev)).json().result).toBe("refund_updated");
    expect((await webhook(ev)).json().result).toBe("replayed");
    expect(await entriesFor(`refund:${r.refund.id}:`)).toHaveLength(2);
  });

  it("a refund made at the provider is recorded and capped", async () => {
    const { payment } = await paid(3_000);
    const ev = { id: "evt-6", type: "refund_completed", providerRefundId: "EXT-1", providerPaymentId: payment.providerPaymentId, amountMinor: "1000", currency: "USD" };
    expect((await webhook(ev)).json().result).toBe("refund_recorded");
    expect((await webhook(ev)).json().result).toBe("replayed");
    const [ext] = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(ext!.createdBy).toBeNull();
    const over = { ...ev, id: "evt-7", providerRefundId: "EXT-2", amountMinor: "5000" };
    expect((await webhook(over)).json().result).toBe("ignored");
  });

  it("the trial balance nets to zero per currency and the statement tracks 1005", async () => {
    const t = await token(["ledger:read"]);
    const tb = await app.inject({ url: "/v1/ledger/trial-balance", headers: bearer(t) });
    expect(tb.statusCode).toBe(200);
    const body = tb.json();
    expect(body.totals.length).toBeGreaterThan(0);
    for (const x of body.totals) {
      expect(x.balanced).toBe(true);
      expect(x.debitMinor).toBe(x.creditMinor);
    }
    const acct = (c: string) => body.accounts.find((a: { code: string }) => a.code === c);
    expect(acct("1005").debitMinor).toBeGreaterThan(acct("1005").creditMinor);

    const st = await app.inject({ url: "/v1/ledger/accounts/1005/statement?limit=500", headers: bearer(t) });
    expect(st.statusCode).toBe(200);
    const s = st.json();
    expect(s.openingMinor).toBe(0);
    expect(s.closingMinor).toBe(acct("1005").debitMinor - acct("1005").creditMinor);
    expect((await app.inject({ url: "/v1/ledger/accounts/9999/statement", headers: bearer(t) })).statusCode).toBe(404);
  });

  describe("staff routes", () => {
    it("enforce scopes", async () => {
      const { payment } = await paid(1_500);
      const none = await token(["catalog:read"]);
      expect((await app.inject({ url: "/v1/payments", headers: bearer(none) })).statusCode).toBe(403);
      expect((await app.inject({ url: "/v1/ledger/trial-balance", headers: bearer(none) })).statusCode).toBe(403);
      const read = await token(["payments:read"]);
      const got = await app.inject({ url: `/v1/payments/${payment.id}`, headers: bearer(read) });
      expect(got.statusCode).toBe(200);
      expect(got.json()).toMatchObject({ id: payment.id, amountMinor: 1500, refundableMinor: 1500, intentState: "confirmed" });
      const list = await app.inject({ url: `/v1/payments?orderId=${payment.orderId}`, headers: bearer(read) });
      expect(list.json().payments).toHaveLength(1);
      const refundWithReadOnly = await app.inject({ method: "POST", url: `/v1/payments/${payment.id}/refunds`, headers: { ...bearer(read), "idempotency-key": "idem-0000001" }, payload: { amountMinor: 100, reason: "nope" } });
      expect(refundWithReadOnly.statusCode).toBe(403);
    });

    it("refund requires an Idempotency-Key, is audited once, and replays", async () => {
      const { payment } = await paid(2_500);
      const t = await token(["payments:refund", "payments:read"]);
      const url = `/v1/payments/${payment.id}/refunds`;
      const missing = await app.inject({ method: "POST", url, headers: bearer(t), payload: { amountMinor: 100, reason: "no key" } });
      expect(missing.statusCode).toBe(400);
      const h = { ...bearer(t), "idempotency-key": "idem-route-001" };
      const a = await app.inject({ method: "POST", url, headers: h, payload: { amountMinor: 700, reason: "goodwill" } });
      expect(a.statusCode).toBe(200);
      expect(a.json().replayed).toBe(false);
      const b = await app.inject({ method: "POST", url, headers: h, payload: { amountMinor: 700, reason: "goodwill" } });
      expect(b.json()).toMatchObject({ replayed: true, refund: { id: a.json().refund.id } });
      const over = await app.inject({ method: "POST", url, headers: { ...bearer(t), "idempotency-key": "idem-route-002" }, payload: { amountMinor: 1_801, reason: "over" } });
      expect(over.statusCode).toBe(409);
      expect(over.json().code).toBe("refund_exceeds_payment");
      const audits = await db.select().from(auditLog).where(and(eq(auditLog.action, "payment.refund"), eq(auditLog.entityId, payment.id)));
      expect(audits).toHaveLength(1);
    });

    it("are exposed as MCP tools", async () => {
      const t = await token(["payments:read", "payments:refund", "ledger:read"]);
      const res = await app.inject({
        method: "POST",
        url: "/mcp",
        headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...bearer(t) },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      const names = (res.json().result.tools as { name: string }[]).map((x) => x.name);
      expect(names).toEqual(expect.arrayContaining(["list_payments", "get_payment", "refund_payment", "get_trial_balance", "get_account_statement"]));
    });
  });

  it("property: random capture/refund sequences keep the books balanced and the cap intact", async () => {
    const op = fc.oneof(
      fc.record({ kind: fc.constant("refund" as const), pct: fc.integer({ min: 1, max: 70 }), fail: fc.boolean(), pending: fc.boolean() }),
      fc.record({ kind: fc.constant("recapture" as const) }),
      fc.record({ kind: fc.constant("webhook" as const) }),
    );
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 100, max: 500_000 }), fc.array(op, { maxLength: 8 }), async (total, ops) => {
        const { intent, payment } = await paid(total);
        let n = 0;
        for (const o of ops) {
          if (o.kind === "recapture") await capturePayment(db, rails, { intentId: intent.id });
          else if (o.kind === "webhook") {
            await webhook({ id: `p-${payment.id}`, type: "capture_completed", providerId: intent.providerId, providerPaymentId: payment.providerPaymentId, amountMinor: String(total), currency: "USD" });
          } else {
            const amt = BigInt(Math.max(1, Math.floor((total * o.pct) / 100)));
            if (o.fail) fake.failNext("refund", new RailError("transient", "down"));
            else fake.nextRefundPending = o.pending;
            try {
              await refundPayment(db, rails, { paymentId: payment.id, amountMinor: amt, reason: "prop", idempotencyKey: `prop-${payment.id}-${n++}` });
            } catch (e) {
              expect([409, 502]).toContain((e as { status?: number }).status);
            }
            fake.nextRefundPending = false;
          }
        }
        // cap invariant
        const rs = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
        const live = rs.filter((r) => r.state !== "failed").reduce((a, r) => a + r.amountMinor, 0n);
        expect(live <= BigInt(total)).toBe(true);
        // per-payment ledger: balanced, and 1005 net = amount - fee - succeeded refunds
        const keys = [`payment:${payment.id}:%`, ...rs.map((r) => `refund:${r.id}:%`)];
        const rows = (await db.execute(sql`
          select a.code, l.debit_minor::text as d, l.credit_minor::text as c
          from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
          where e.posting_key like any (${sql.raw(`array[${keys.map((k) => `'${k}'`).join(",")}]`)})`)).rows as { code: string; d: string; c: string }[];
        const sum = (f: (r: { code: string; d: string; c: string }) => bigint) => rows.reduce((a, r) => a + f(r), 0n);
        expect(sum((r) => BigInt(r.d))).toBe(sum((r) => BigInt(r.c)));
        const succeeded = rs.filter((r) => r.state === "succeeded").reduce((a, r) => a + r.amountMinor, 0n);
        const net1005 = sum((r) => (r.code === "1005" ? BigInt(r.d) - BigInt(r.c) : 0n));
        const feeRow = rows.filter((r) => r.code === "6010").reduce((a, r) => a + BigInt(r.d), 0n);
        expect(net1005).toBe(BigInt(total) - feeRow - succeeded);
        expect(rows.filter((r) => r.code === "2010").reduce((a, r) => a + BigInt(r.c) - BigInt(r.d), 0n)).toBe(BigInt(total) - succeeded);
        // order state agrees with refunds
        const [o] = await db.select().from(orders).where(eq(orders.id, payment.orderId));
        expect(o!.state).toBe(succeeded === 0n ? "paid" : succeeded === BigInt(total) ? "refunded" : "partially_refunded");
      }),
      { numRuns: 25 },
    );
    const tb = (await db.execute(sql`select currency, sum(debit_minor) = sum(credit_minor) as ok from journal_lines group by currency`)).rows as { ok: boolean }[];
    expect(tb.every((r) => r.ok)).toBe(true);
  }, 120_000);
});
