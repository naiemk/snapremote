import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { analyticsEvents, apiTokens, auditLog, countries, createDb, deliveries, orderItems, orders, payments, productVariants, products, refunds, runMigrations, users } from "@snapremote/db";
import { and, eq, sql } from "drizzle-orm";
import fc from "fast-check";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { RailError } from "../src/payments/rail.js";
import { Rails, configureRails } from "../src/payments/rails.js";
import { PayPalRail } from "../src/payments/paypal.js";
import { recognitionEntry } from "../src/ledger/rules.js";
import { money } from "@snapremote/money";
import { capturePayment, createPaymentIntent, handleWebhookEvent, postRevenueRecognition, reconcilePendingRefunds, refundPayment, refundRequestId } from "../src/payments/service.js";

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

/** Salts webhook event ids so audit/dedupe rows left by earlier runs or tests in a shared DB cannot change counts. */
const RUN = Math.random().toString(36).slice(2, 8);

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
    fake = new FakeRail({ webhookSecret: "fake-secret" });
    rails = new Rails([fake], "fake");
    app = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: true, rateLimit: false, rails });
    const [u] = await db.insert(users).values({ email: `payer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com` }).returning();
    userId = u!.id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  async function mkOrder(total: number) {
    const [o] = await db
      .insert(orders)
      .values({ ref: `SR-T-${Date.now()}-${++seq}`, userId, currency: "EUR", subtotalMinor: BigInt(total), totalMinor: BigInt(total) })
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
    const ev = { id: `evt-1-${RUN}`, type: "capture_completed", providerId: intent.providerId, providerPaymentId: payment.providerPaymentId, amountMinor: "5000", currency: "EUR" };
    for (let i = 0; i < 2; i++) {
      const res = await webhook(ev);
      expect(res.statusCode).toBe(200);
      expect(res.json().result).toBe("replayed");
    }
    expect(await entryCount()).toBe(before);
    expect(await db.select().from(payments).where(eq(payments.intentId, intent.id))).toHaveLength(1);
  });

  /** Paid events are fire-and-forget after commit: wait until the expected count shows (or settles at 0). */
  async function paidEventCount(orderId: string, expected: number) {
    let n = -1;
    for (let i = 0; i < 40; i++) {
      n = (await db.select().from(analyticsEvents).where(and(eq(analyticsEvents.name, "paid"), sql`${analyticsEvents.props}->>'orderId' = ${orderId}`))).length;
      if (n >= expected) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise((r) => setTimeout(r, 150));
    return (await db.select().from(analyticsEvents).where(and(eq(analyticsEvents.name, "paid"), sql`${analyticsEvents.props}->>'orderId' = ${orderId}`))).length;
  }

  it("a capture writes exactly one paid analytics row; replays and a webhook after the capture write none", async () => {
    const { order, intent, payment } = await paid(4_500);
    expect(await paidEventCount(order.id, 1)).toBe(1);
    await capturePayment(db, rails, { intentId: intent.id });
    const ev = { id: `evt-paidev-${RUN}`, type: "capture_completed", providerId: intent.providerId, providerPaymentId: payment.providerPaymentId, amountMinor: "4500", currency: "EUR" };
    expect((await webhook(ev)).json().result).toBe("replayed");
    expect(await paidEventCount(order.id, 2)).toBe(1);
  });

  it("a capture webhook alone (buyer closed the tab) records the payment once", async () => {
    const o = await mkOrder(7_000);
    const { intent } = await createPaymentIntent(db, rails, { orderId: o.id });
    const ev = { id: `evt-2-${RUN}`, type: "capture_completed", providerId: intent.providerId, providerPaymentId: `FAKECAP-webhookonly1-${RUN}`, amountMinor: "7000", currency: "EUR" };
    expect((await webhook(ev)).json().result).toBe("captured");
    expect((await webhook(ev)).json().result).toBe("replayed");
    const [after] = await db.select().from(orders).where(eq(orders.id, o.id));
    expect(after!.state).toBe("paid");
  });

  it("rejects a webhook with a bad signature and flags unknown intents", async () => {
    expect((await webhook({ id: "x", type: "capture_completed" }, "nope")).statusCode).toBe(400);
    const ev = { id: `evt-3-${RUN}`, type: "capture_completed", providerId: "FAKE-USD-1-unknown", providerPaymentId: `CAPX-${RUN}`, amountMinor: "1", currency: "EUR" };
    expect((await webhook(ev)).json().result).toBe("flagged");
    const audits = await db.select().from(auditLog).where(and(eq(auditLog.action, "payment.webhook_unapplied"), eq(auditLog.entityId, `fake:evt-3-${RUN}`)));
    expect(audits).toHaveLength(1);
  });

  it("an underpayment is recorded but does not mark the order paid", async () => {
    const o = await mkOrder(9_000);
    const { intent } = await createPaymentIntent(db, rails, { orderId: o.id });
    const ev = { id: `evt-4-${RUN}`, type: "capture_completed", providerId: intent.providerId, providerPaymentId: `FAKECAP-under00001-${RUN}`, amountMinor: "8000", currency: "EUR" };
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
      db.insert(refunds).values({ paymentId: payment.id, orderId: payment.orderId, rail: "fake", amountMinor: 1_001n, currency: "EUR", reason: "raw", idempotencyKey: "raw-1" }),
    ).rejects.toThrow();
  });

  async function mkDelivery(orderId: string, feeMinor: number) {
    await db.insert(countries).values({ code: "ZZ", addressSchema: {} }).onConflictDoNothing();
    const [d] = await db
      .insert(deliveries)
      .values({ orderId, ref: `D-${Date.now()}-${++seq}`, addressSnapshot: {}, countryCode: "ZZ", deliveryDate: "2026-01-01", deliveryFeeMinor: BigInt(feeMinor), currency: "EUR", trackingTokenHash: `h${seq}${Date.now()}` })
      .returning();
    return d!;
  }

  it("a refund debits 4200 only once the delivery's revenue is recognised; order state does not decide", async () => {
    const { order, payment } = await paid(2_000);
    const d = await mkDelivery(order.id, 2_000);
    await db.update(orders).set({ state: "completed" }).where(eq(orders.id, order.id));
    const early = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 100n, reason: "before recognition", idempotencyKey: "key-late0000", deliveryId: d.id });
    expect((await entriesFor(`refund:${early.refund.id}:`)).map((x) => x.code)).toEqual(["1005", "2010"]);
    expect((await db.transaction((tx) => postRevenueRecognition(tx, d.id))).posted).toBe(true);
    expect((await db.transaction((tx) => postRevenueRecognition(tx, d.id))).posted).toBe(false);
    for (const [i, amt] of [500n, 700n].entries()) {
      const r = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: amt, reason: "after recognition", idempotencyKey: `key-late100${i}`, deliveryId: d.id });
      expect((await entriesFor(`refund:${r.refund.id}:`)).map((x) => x.code)).toEqual(["1005", "4200"]);
    }
    // 2010 nets to zero (the early refund released 100, recognition took the other 1900) and revenue is not overstated.
    const bal = async (code: string) =>
      BigInt(
        ((await db.execute(sql`
          select coalesce(sum(l.credit_minor - l.debit_minor), 0)::text as b
          from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
          where a.code = ${code} and (e.posting_key = ${`payment:${payment.id}:capture`} or e.posting_key = ${`delivery:${d.id}:recognize`}
            or e.posting_key in (select 'refund:' || id || ':payout' from refunds where payment_id = ${payment.id}))`)).rows[0] as { b: string }).b,
      );
    expect(await bal("2010")).toBe(0n);
    expect(await entriesFor(`delivery:${d.id}:recognize`)).toEqual([
      { posting_key: `delivery:${d.id}:recognize`, code: "2010", d: "1900", c: "0" },
      { posting_key: `delivery:${d.id}:recognize`, code: "4010", d: "0", c: "1900" },
    ]);
  });

  it("recognition splits product and delivery revenue", () => {
    const e = recognitionEntry({ deliveryId: "d1", product: money(900, "EUR"), delivery: money(100, "EUR") });
    expect(e.postingKey).toBe("delivery:d1:recognize");
    expect(e.lines).toEqual([{ account: "2010", debit: 1000n }, { account: "4000", credit: 900n }, { account: "4010", credit: 100n }]);
    expect(recognitionEntry({ deliveryId: "d2", product: money(900, "EUR"), delivery: money(0, "EUR") }).lines).toHaveLength(2);
  });

  it("a rail failure leaves a pending refund (cap held, no ledger) and the same key resumes it", async () => {
    const { payment } = await paid(3_000);
    const before = await entryCount();
    fake.failNext("refund", new RailError("transient", "PayPal down"));
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 1_000n, reason: "rail fails", idempotencyKey: "key-fail0001" })).rejects.toMatchObject({ status: 502, code: "refund_pending" });
    expect(await entryCount()).toBe(before);
    const rows = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.state).toBe("pending");
    // the pending row holds the cap
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 2_500n, reason: "x", idempotencyKey: "key-fail0002" })).rejects.toMatchObject({ code: "refund_exceeds_payment" });
    const ok = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 1_000n, reason: "rail fails", idempotencyKey: "key-fail0001" });
    expect(ok.refund.id).toBe(rows[0]!.id);
    expect(ok.refund.state).toBe("succeeded");
  });

  it("a definite decline marks the refund failed and frees the cap", async () => {
    const { payment } = await paid(3_000);
    fake.failNext("refund", new RailError("declined", "no"));
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 3_000n, reason: "declined", idempotencyKey: "key-decl0001" })).rejects.toMatchObject({ status: 402, code: "refund_declined" });
    const [r] = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(r!.state).toBe("failed");
    expect((await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 3_000n, reason: "again", idempotencyKey: "key-decl0002" })).refund.state).toBe("succeeded");
  });

  /** Succeeds at the provider, then the response is lost. */
  class LostResponseRail extends FakeRail {
    lose = 0;
    override async refund(input: Parameters<FakeRail["refund"]>[0]) {
      const r = await super.refund(input);
      if (this.lose > 0) {
        this.lose--;
        throw new RailError("transient", "timeout");
      }
      return r;
    }
  }

  it("a timeout after a successful provider refund resends the same request id: no double payout", async () => {
    const { payment } = await paid(5_000);
    const flaky = new LostResponseRail();
    const r2 = new Rails([flaky], "fake");
    flaky.lose = 1;
    const args = { paymentId: payment.id, amountMinor: 2_000n, reason: "timeout", idempotencyKey: "key-time0001" };
    await expect(refundPayment(db, r2, args)).rejects.toMatchObject({ code: "refund_pending" });
    const retry = await refundPayment(db, r2, args);
    expect(retry.refund.state).toBe("succeeded");
    const refundCalls = flaky.calls.filter((c) => c.op === "refund").map((c) => (c.input as { requestId: string }).requestId);
    expect(refundCalls).toHaveLength(2);
    expect(new Set(refundCalls).size).toBe(1);
    expect(refundCalls[0]).toBe(refundRequestId(payment.id, "key-time0001"));
    expect(refundCalls[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(await entriesFor(`refund:${retry.refund.id}:`)).toHaveLength(2);
    expect(await db.select().from(refunds).where(eq(refunds.paymentId, payment.id))).toHaveLength(1);
  });

  it("reconcile finalizes stale pending refunds; a webhook with no reference matches a pending refund by amount", async () => {
    const flaky = new LostResponseRail();
    const r2 = new Rails([flaky], "fake");
    const { payment: p1 } = await paid(4_000);
    flaky.lose = 1;
    await expect(refundPayment(db, r2, { paymentId: p1.id, amountMinor: 1_500n, reason: "rec", idempotencyKey: "key-recn0001" })).rejects.toMatchObject({ code: "refund_pending" });
    const out = await reconcilePendingRefunds(db, r2, { olderThanMs: -1 });
    expect(out.succeeded).toBeGreaterThanOrEqual(1);
    const [row1] = await db.select().from(refunds).where(eq(refunds.paymentId, p1.id));
    expect(row1!.state).toBe("succeeded");

    const { payment: p2 } = await paid(4_000);
    flaky.lose = 1;
    await expect(refundPayment(db, r2, { paymentId: p2.id, amountMinor: 1_200n, reason: "wh", idempotencyKey: "key-recn0002" })).rejects.toMatchObject({ code: "refund_pending" });
    const ev = { id: `evt-match-1-${RUN}`, type: "refund_completed", providerRefundId: `PP-REAL-1-${RUN}`, providerPaymentId: p2.providerPaymentId, amountMinor: "1200", currency: "EUR" };
    expect((await webhook(ev)).json().result).toBe("refund_updated");
    const rows = await db.select().from(refunds).where(eq(refunds.paymentId, p2.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "succeeded", providerRefundId: `PP-REAL-1-${RUN}` });
  });

  it("with a provider refund id, retry and reconcile only read the refund status and never POST again", async () => {
    const f = new FakeRail({ webhookSecret: "fake-secret" });
    const r2 = new Rails([f], "fake");
    const { payment } = await paid(4_000);
    f.nextRefundPending = true;
    const args = { paymentId: payment.id, amountMinor: 1_000n, reason: "pending", idempotencyKey: "key-getr0001" };
    const first = await refundPayment(db, r2, args);
    expect(first.refund.state).toBe("pending");
    const id = first.refund.providerRefundId!;
    f.refundStatuses.set(id, "pending");
    expect((await refundPayment(db, r2, args)).refund.state).toBe("pending");
    await reconcilePendingRefunds(db, r2, { olderThanMs: -1 });
    f.refundStatuses.set(id, "completed");
    const out = await reconcilePendingRefunds(db, r2, { olderThanMs: -1 });
    expect(out.succeeded).toBeGreaterThanOrEqual(1);
    expect((await db.select().from(refunds).where(eq(refunds.id, first.refund.id)))[0]!.state).toBe("succeeded");
    expect(f.calls.filter((c) => c.op === "refund" && (c.input as { reference: string }).reference === first.refund.id)).toHaveLength(1);
    expect(f.calls.filter((c) => c.op === "getRefund" && c.input === id).length).toBeGreaterThanOrEqual(3);
  });

  it("a pending refund older than 24h with no provider id is not re-POSTed and is flagged for review", async () => {
    const flaky = new LostResponseRail();
    const r2 = new Rails([flaky], "fake");
    const { payment } = await paid(4_000);
    flaky.lose = 1;
    await expect(refundPayment(db, r2, { paymentId: payment.id, amountMinor: 700n, reason: "old", idempotencyKey: "key-old00001" })).rejects.toMatchObject({ code: "refund_pending" });
    const [row] = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    await db.execute(sql`update refunds set created_at = now() - interval '25 hours' where id = ${row!.id}`);
    const mine = () => flaky.calls.filter((c) => c.op === "refund" && (c.input as { reference: string }).reference === row!.id).length;
    const before = mine();
    // reconcile skips such rows (they would starve the batch); the same-key retry is what flags it
    await reconcilePendingRefunds(db, r2, { olderThanMs: -1 });
    expect(mine()).toBe(before);
    await expect(refundPayment(db, r2, { paymentId: payment.id, amountMinor: 700n, reason: "old", idempotencyKey: "key-old00001" })).resolves.toMatchObject({ refund: { state: "pending" } });
    expect(mine()).toBe(before);
    expect((await db.select().from(refunds).where(eq(refunds.id, row!.id)))[0]!.state).toBe("pending");
    expect(await db.select().from(auditLog).where(and(eq(auditLog.action, "refund.needs_review"), eq(auditLog.entityId, row!.id)))).toHaveLength(1);
  });

  it("an event with no custom_id that fits two pending refunds is flagged and changes neither", async () => {
    const flaky = new LostResponseRail();
    const r2 = new Rails([flaky], "fake");
    const { payment } = await paid(4_000);
    for (const k of ["key-amb00001", "key-amb00002"]) {
      flaky.lose = 1;
      await expect(refundPayment(db, r2, { paymentId: payment.id, amountMinor: 500n, reason: "amb", idempotencyKey: k })).rejects.toMatchObject({ code: "refund_pending" });
    }
    const ev = { id: `evt-amb-1-${RUN}`, type: "refund_completed", providerRefundId: `PP-AMB-1-${RUN}`, providerPaymentId: payment.providerPaymentId, amountMinor: "500", currency: "EUR" };
    expect((await webhook(ev)).json().result).toBe("flagged");
    const failed = { ...ev, id: `evt-amb-2-${RUN}`, type: "refund_failed" };
    expect((await webhook(failed)).json().result).toBe("flagged");
    const rows = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.state === "pending" && r.providerRefundId === null)).toBe(true);
  });

  it("two refunds racing with the same Idempotency-Key make one row and one rail call", async () => {
    const f = new FakeRail({ webhookSecret: "fake-secret" });
    const r2 = new Rails([f], "fake");
    const { payment } = await paid(3_000);
    const args = { paymentId: payment.id, amountMinor: 1_000n, reason: "same key", idempotencyKey: "key-same0001" };
    const [a, b] = await Promise.all([refundPayment(db, r2, args), refundPayment(db, r2, args)]);
    expect(a.refund.id).toBe(b.refund.id);
    expect(await db.select().from(refunds).where(eq(refunds.paymentId, payment.id))).toHaveLength(1);
    expect(f.calls.filter((c) => c.op === "refund")).toHaveLength(1);
  });

  async function mkDiscountOrder(items: number[], discount: number) {
    const subtotal = items.reduce((a, b) => a + b, 0);
    const [o] = await db
      .insert(orders)
      .values({ ref: `SR-T-${Date.now()}-${++seq}`, userId, currency: "EUR", subtotalMinor: BigInt(subtotal), discountMinor: BigInt(discount), totalMinor: BigInt(subtotal - discount) })
      .returning();
    const [p] = await db.insert(products).values({ slug: `p-${Date.now()}-${++seq}` }).returning();
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `sku-${Date.now()}-${++seq}` }).returning();
    const ds = [];
    for (const amt of items) {
      const d = await mkDelivery(o!.id, 0);
      await db.insert(orderItems).values({ orderId: o!.id, deliveryId: d.id, variantId: v!.id, nameSnapshot: {}, unit: "pcs", priceListVersion: 1, qty: 1, unitPriceMinor: BigInt(amt), lineTotalMinor: BigInt(amt), currency: "EUR" });
      ds.push(d);
    }
    const { intent } = await createPaymentIntent(db, rails, { orderId: o!.id });
    const cap = await capturePayment(db, rails, { intentId: intent.id });
    return { order: o!, payment: cap.payment!, ds };
  }
  async function balanceOf(code: string, side: "credit" | "debit", prefixes: string[]) {
    const r = await db.execute(sql`
      select coalesce(sum(l.credit_minor - l.debit_minor), 0)::text as b, coalesce(sum(l.credit_minor), 0)::text as c
      from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
      where a.code = ${code} and (${sql.join(prefixes.map((x) => sql`e.posting_key like ${x + "%"}`), sql` or `)})`);
    const row = r.rows[0] as { b: string; c: string };
    return BigInt(side === "credit" ? row.c : row.b);
  }

  it("the last delivery's discount remainder ignores refunds netted out of earlier recognitions", async () => {
    const { payment, ds } = await mkDiscountOrder([1000, 1000], 100);
    await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 300n, reason: "before recognition", idempotencyKey: "key-disc0001", deliveryId: ds[0]!.id });
    for (const d of ds) await db.transaction((tx) => postRevenueRecognition(tx, d.id));
    const refundIds = (await db.select().from(refunds).where(eq(refunds.paymentId, payment.id))).map((r) => `refund:${r.id}:`);
    const prefixes = [`payment:${payment.id}:capture`, ...ds.map((d) => `delivery:${d.id}:recognize`), ...refundIds];
    expect(await balanceOf("2010", "debit", prefixes)).toBe(0n);
    // 2000 of items - 100 discount - 300 refunded = 1600 recognised as revenue
    expect(await balanceOf("4000", "credit", ds.map((d) => `delivery:${d.id}:recognize`))).toBe(1600n);
  });

  it("order-level refunds that succeed before recognition are netted against the final delivery", async () => {
    const { payment, ds } = await mkDiscountOrder([1000, 1000], 0);
    const r = await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 300n, reason: "order level", idempotencyKey: "key-ordl0001" });
    expect((await entriesFor(`refund:${r.refund.id}:`)).map((x) => x.code)).toEqual(["1005", "2010"]);
    for (const d of ds) await db.transaction((tx) => postRevenueRecognition(tx, d.id));
    const prefixes = [`payment:${payment.id}:capture`, ...ds.map((d) => `delivery:${d.id}:recognize`), `refund:${r.refund.id}:`];
    expect(await balanceOf("2010", "debit", prefixes)).toBe(0n);
    expect(await balanceOf("4000", "credit", ds.map((d) => `delivery:${d.id}:recognize`))).toBe(1700n);
  });

  it("reconcile is not starved by 50 stuck needs_review rows", async () => {
    const flaky = new LostResponseRail();
    const r2 = new Rails([flaky], "fake");
    const { payment } = await paid(10_000);
    await db.insert(refunds).values(
      Array.from({ length: 52 }, (_, i) => ({
        paymentId: payment.id,
        orderId: payment.orderId,
        rail: payment.rail,
        state: "pending" as const,
        amountMinor: 1n,
        currency: payment.currency,
        reason: "stuck",
        idempotencyKey: `${payment.id}:stuck-${i}`,
        createdAt: new Date(Date.now() - 48 * 3600_000),
        updatedAt: new Date(Date.now() - 48 * 3600_000),
      })),
    );
    flaky.lose = 1;
    await expect(refundPayment(db, r2, { paymentId: payment.id, amountMinor: 500n, reason: "fresh", idempotencyKey: "key-starve01" })).rejects.toMatchObject({ code: "refund_pending" });
    await reconcilePendingRefunds(db, r2, { olderThanMs: -1 });
    const [fresh] = await db.select().from(refunds).where(eq(refunds.idempotencyKey, `${payment.id}:key-starve01`));
    expect(fresh!.state).toBe("succeeded");
  });

  it("a refund lease stops a concurrent retry from POSTing again, and expires after a minute", async () => {
    const f = new FakeRail({ webhookSecret: "fake-secret" });
    const r2 = new Rails([f], "fake");
    const { payment } = await paid(3_000);
    const args = { paymentId: payment.id, amountMinor: 400n, reason: "lease", idempotencyKey: "key-lease001" };
    f.failNext("refund", new RailError("transient", "down"));
    await expect(refundPayment(db, r2, args)).rejects.toMatchObject({ code: "refund_pending" });
    const [row] = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(row!.attemptAt).toBeNull(); // released after the failed attempt
    await db.execute(sql`update refunds set attempt_at = now() where id = ${row!.id}`);
    const posts = () => f.calls.filter((c) => c.op === "refund").length;
    const p0 = posts();
    const held = await refundPayment(db, r2, args);
    expect(held.refund.state).toBe("pending");
    expect(posts()).toBe(p0);
    await db.execute(sql`update refunds set attempt_at = now() - interval '2 minutes' where id = ${row!.id}`);
    const done = await refundPayment(db, r2, args);
    expect(done.refund.state).toBe("succeeded");
  });

  it("an unparsed webhook event is audited and acknowledged with no state change", async () => {
    const before = { refunds: (await db.select().from(refunds)).length, payments: (await db.select().from(payments)).length, entries: await entryCount() };
    const res = await webhook({ id: `evt-unp-1-${RUN}`, type: "unparsed" });
    expect(res.statusCode).toBe(200);
    expect(res.json().result).toBe("flagged");
    expect(await db.select().from(auditLog).where(and(eq(auditLog.action, "payment.webhook_unapplied"), eq(auditLog.entityId, `fake:evt-unp-1-${RUN}`)))).toHaveLength(1);
    expect({ refunds: (await db.select().from(refunds)).length, payments: (await db.select().from(payments)).length, entries: await entryCount() }).toEqual(before);
  });

  it("PayPal turns a capture or refund event without an amount into an unparsed event", async () => {
    const fetchOk = (async (url: string) =>
      new Response(JSON.stringify(String(url).endsWith("/oauth2/token") ? { access_token: "t", expires_in: 3600 } : { verification_status: "SUCCESS" }))) as unknown as typeof fetch;
    const pp = new PayPalRail({ clientId: "i", clientSecret: "s", webhookId: "w", env: "sandbox", fetch: fetchOk });
    const hdr = { "paypal-transmission-id": "1", "paypal-transmission-time": "t", "paypal-transmission-sig": "s", "paypal-cert-url": "u", "paypal-auth-algo": "a" };
    for (const type of ["PAYMENT.CAPTURE.COMPLETED", "PAYMENT.REFUND.COMPLETED"]) {
      const ev = await pp.parseWebhook(JSON.stringify({ id: `WH-${type}-${RUN}`, event_type: type, resource: {} }), hdr);
      expect(ev.kind).toBe("unparsed");
      expect(await handleWebhookEvent(db, "paypal", ev)).toBe("flagged");
      expect(await db.select().from(auditLog).where(and(eq(auditLog.action, "payment.webhook_unapplied"), eq(auditLog.entityId, `paypal:WH-${type}-${RUN}`)))).toHaveLength(1);
    }
  });

  it("two refunds racing for the same payment respect the cap", async () => {
    const { payment } = await paid(10_000);
    const mk = (k: string) => refundPayment(db, rails, { paymentId: payment.id, amountMinor: 6_000n, reason: "race", idempotencyKey: k });
    const res = await Promise.allSettled([mk("key-race0001"), mk("key-race0002")]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const bad = res.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(bad.reason).toMatchObject({ code: "refund_exceeds_payment" });
    const rows = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(rows).toHaveLength(1);
  });

  it("an idempotent replay with a different reason or delivery is a conflict", async () => {
    const { order, payment } = await paid(2_000);
    const d = await mkDelivery(order.id, 0);
    const base = { paymentId: payment.id, amountMinor: 100n, reason: "one", idempotencyKey: "key-conf0001" };
    await refundPayment(db, rails, base);
    await expect(refundPayment(db, rails, { ...base, reason: "two" })).rejects.toMatchObject({ code: "idempotency_conflict" });
    await expect(refundPayment(db, rails, { ...base, deliveryId: d.id })).rejects.toMatchObject({ code: "idempotency_conflict" });
  });

  it("flags (audit + 200) a capture reversal, a capture on a cancelled order, and a foreign-currency external refund", async () => {
    const unapplied = async (id: string) => (await db.select().from(auditLog).where(and(eq(auditLog.action, "payment.webhook_unapplied"), eq(auditLog.entityId, `fake:${id}`)))).length;
    const { payment } = await paid(2_000);
    const rev = { id: `evt-rev-1-${RUN}`, kind: "capture_reversed" as const, eventId: `evt-rev-1-${RUN}`, type: "PAYMENT.CAPTURE.REVERSED", providerPaymentId: payment.providerPaymentId, raw: {} };
    expect(await handleWebhookEvent(db, "fake", rev)).toBe("flagged");
    expect(await unapplied(`evt-rev-1-${RUN}`)).toBe(1);

    const o = await mkOrder(900);
    const { intent } = await createPaymentIntent(db, rails, { orderId: o.id });
    await db.update(orders).set({ state: "cancelled" }).where(eq(orders.id, o.id));
    const cap = { id: `evt-canc-1-${RUN}`, type: "capture_completed", providerId: intent.providerId, providerPaymentId: `CAP-CANC-1-${RUN}`, amountMinor: "900", currency: "EUR" };
    expect((await webhook(cap)).json().result).toBe("captured");
    expect(await unapplied(`evt-canc-1-${RUN}`)).toBe(1);
    expect(await db.select().from(payments).where(eq(payments.orderId, o.id))).toHaveLength(1);

    const eur = { id: `evt-eur-1-${RUN}`, type: "refund_completed", providerRefundId: `EXT-EUR-${RUN}`, providerPaymentId: payment.providerPaymentId, amountMinor: "100", currency: "USD" };
    expect((await webhook(eur)).json().result).toBe("flagged");
    expect(await unapplied(`evt-eur-1-${RUN}`)).toBe(1);
  });

  const nonDev = { authSecret: "x".repeat(32), emailSender: { sendOtp: async () => undefined } };
  it("the fake rail refuses to start outside devMode, and its webhook route is 404 there", async () => {
    await expect(buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: false, rateLimit: false, rails, ...nonDev })).rejects.toThrow(/fake/i);
    const pp = new PayPalRail({ clientId: "i", clientSecret: "s", webhookId: "w", env: "sandbox", fetch: (async () => new Response("{}")) as unknown as typeof fetch });
    const prod = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: false, rateLimit: false, rails: new Rails([pp], "paypal"), ...nonDev });
    const res = await prod.inject({ method: "POST", url: "/v1/webhooks/fake", headers: { "content-type": "application/json", "x-fake-signature": "fake-secret" }, payload: "{}" });
    expect(res.statusCode).toBe(404);
    await prod.close();
    configureRails(rails); // buildApp sets the process-wide rails; put the fake back for the other tests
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
    const ev = { id: `evt-5-${RUN}`, type: "refund_completed", providerRefundId: r.refund.providerRefundId, providerPaymentId: payment.providerPaymentId, reference: r.refund.id, amountMinor: "2000", currency: "EUR" };
    expect((await webhook(ev)).json().result).toBe("refund_updated");
    expect((await webhook(ev)).json().result).toBe("replayed");
    expect(await entriesFor(`refund:${r.refund.id}:`)).toHaveLength(2);
  });

  it("a refund made at the provider is recorded and capped", async () => {
    const { payment } = await paid(3_000);
    const ev = { id: `evt-6-${RUN}`, type: "refund_completed", providerRefundId: `EXT-1-${RUN}`, providerPaymentId: payment.providerPaymentId, amountMinor: "1000", currency: "EUR" };
    expect((await webhook(ev)).json().result).toBe("refund_recorded");
    expect((await webhook(ev)).json().result).toBe("replayed");
    const [ext] = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(ext!.createdBy).toBeNull();
    const over = { ...ev, id: `evt-7-${RUN}`, providerRefundId: `EXT-2-${RUN}`, amountMinor: "5000" };
    expect((await webhook(over)).json().result).toBe("flagged");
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
    const acct = (c: string) => body.accounts.find((a: { code: string; currency: string }) => a.code === c && a.currency === "EUR");
    expect(acct("1005").debitMinor).toBeGreaterThan(acct("1005").creditMinor);

    const st = await app.inject({ url: "/v1/ledger/accounts/1005/statement?limit=500", headers: bearer(t) });
    expect(st.statusCode).toBe(200);
    const s = st.json();
    expect(s.openingMinor).toBe(0);
    expect(s.closingMinor).toBe(acct("1005").debitMinor - acct("1005").creditMinor);
    const lim = await app.inject({ url: "/v1/ledger/accounts/1005/statement?limit=1", headers: bearer(t) });
    expect(lim.json().lines).toHaveLength(1);
    expect(lim.json().closingMinor).toBe(s.closingMinor);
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
            await webhook({ id: `p-${payment.id}`, type: "capture_completed", providerId: intent.providerId, providerPaymentId: payment.providerPaymentId, amountMinor: String(total), currency: "EUR" });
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
