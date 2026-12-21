import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, countries, createDb, deliveries, journalEntries, journalLines, ledgerAccounts, orders, refunds, runMigrations, users } from "@snapremote/db";
import { divRoundHalfEven } from "@snapremote/money";
import { ROLE_PERMISSIONS } from "@snapremote/schemas";
import { eq, inArray } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { RailError } from "../src/payments/rail.js";
import { Rails } from "../src/payments/rails.js";
import { capturePayment, createPaymentIntent, postRevenueRecognition, recordCapture, refundOrphanCapture, refundPayment } from "../src/payments/service.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping CFO tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});
const available = Boolean(container ?? externalUrl);
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const RUN = Math.random().toString(36).slice(2, 8);
/** Random per-run 3-letter currency so reruns on one DB and concurrent suites never share a bucket. */
const randCur = () => Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");

type Totals = { grossSalesMinor: number; refundsMinor: number; refundsBeforeDeliveryMinor: number; netRevenueMinor: number; orders: number; aovMinor: number; cashInMinor: number; paymentFeesMinor: number; cashInByRail: { rail: string; amountMinor: number; payments: number }[] };
type Report = {
  from: string;
  to: string;
  currencies: { currency: string; totals: Record<string, unknown>; openingDeferredRevenueMinor: number; closingDeferredRevenueMinor: number; days: ({ date: string; deferredRevenueMinor: number } & Record<string, unknown>)[] }[];
  refundsPending: { currency: string; count: number; amountMinor: number }[];
};

describe.skipIf(!available)("CFO daily report", () => {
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
    const [u] = await db.insert(users).values({ email: `cfo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com` }).returning();
    userId = u!.id;
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  async function token(scopes: readonly string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes: [...scopes] });
    return t.token;
  }
  async function report(t: string, from: string, to: string) {
    const r = await app.inject({ url: `/v1/ledger/cfo-daily?from=${from}&to=${to}`, headers: bearer(t) });
    expect(r.statusCode).toBe(200);
    return r.json() as Report;
  }
  const cur = (r: Report, c: string) => r.currencies.find((x) => x.currency === c);
  const today = () => new Date().toISOString().slice(0, 10);

  async function mkOrder(total: number, currency = "USD") {
    const [o] = await db.insert(orders).values({ ref: `SR-C-${Date.now()}-${++seq}`, userId, currency, subtotalMinor: BigInt(total), totalMinor: BigInt(total) }).returning();
    return o!;
  }
  async function mkDelivery(orderId: string, feeMinor: number, currency = "USD") {
    await db.insert(countries).values({ code: "ZZ", addressSchema: {} }).onConflictDoNothing();
    const [d] = await db
      .insert(deliveries)
      .values({ orderId, ref: `CD-${Date.now()}-${++seq}`, addressSnapshot: {}, countryCode: "ZZ", deliveryDate: "2026-01-01", deliveryFeeMinor: BigInt(feeMinor), currency, trackingTokenHash: `c${seq}${Date.now()}` })
      .returning();
    return d!;
  }
  /** Back-dated, balanced journal entry (the ledger has no update path, so history is inserted directly). */
  async function backdated(at: string, currency: string, source: { type: string; id: string }, lines: [string, bigint, bigint][]) {
    const accts = await db.select().from(ledgerAccounts).where(inArray(ledgerAccounts.code, lines.map((l) => l[0])));
    await db.transaction(async (tx) => {
      const [e] = await tx.insert(journalEntries).values({ postingKey: `cfo-test:${RUN}:${at}:${source.id}`, sourceType: source.type, sourceId: source.id, postedAt: new Date(at) }).returning();
      await tx.insert(journalLines).values(lines.map(([code, debitMinor, creditMinor]) => ({ entryId: e!.id, accountId: accts.find((a) => a.code === code)!.id, debitMinor, creditMinor, currency })));
    });
  }

  it("live flow: capture, recognise, refund before and after delivery, pending refund move exactly the expected figures today", async () => {
    const t = await token(["ledger:read"]);
    const CUR = randCur();
    const before = await report(t, today(), today());
    const b = cur(before, CUR)?.totals as Record<string, number> | undefined;
    const b0 = (k: string) => b?.[k] ?? 0;
    const pend0 = before.refundsPending.find((p) => p.currency === CUR) ?? { count: 0, amountMinor: 0 };

    const order = await mkOrder(2_000, CUR);
    const { intent } = await createPaymentIntent(db, rails, { orderId: order.id });
    const payment = (await capturePayment(db, rails, { intentId: intent.id })).payment!;
    const d = await mkDelivery(order.id, 2_000, CUR);
    await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 100n, reason: "before delivery", idempotencyKey: "cfo-early-01", deliveryId: d.id });
    await db.transaction((tx) => postRevenueRecognition(tx, d.id));
    await refundPayment(db, rails, { paymentId: payment.id, amountMinor: 500n, reason: "after delivery", idempotencyKey: "cfo-late-001", deliveryId: d.id });
    fake.failNext("refund", new RailError("transient", "down"));
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 300n, reason: "stuck", idempotencyKey: "cfo-pend-001", deliveryId: d.id })).rejects.toMatchObject({ code: "refund_pending" });

    const after = await report(t, today(), today());
    const a = cur(after, CUR)!;
    const tot = a.totals as unknown as Totals;
    expect(tot.grossSalesMinor - b0("grossSalesMinor")).toBe(1_900);
    expect(tot.refundsMinor - b0("refundsMinor")).toBe(500);
    expect(tot.refundsBeforeDeliveryMinor - b0("refundsBeforeDeliveryMinor")).toBe(100);
    expect(tot.netRevenueMinor - b0("netRevenueMinor")).toBe(1_400);
    expect(tot.orders - b0("orders")).toBe(1);
    expect(tot.cashInMinor - b0("cashInMinor")).toBe(2_000);
    expect(tot.paymentFeesMinor - b0("paymentFeesMinor")).toBe(88); // 2.9% of 2000 + 30
    expect(tot.aovMinor).toBe(Number(divRoundHalfEven(BigInt(tot.netRevenueMinor), BigInt(tot.orders))));
    expect(tot.netRevenueMinor).toBe(tot.grossSalesMinor - tot.refundsMinor);
    expect(tot.cashInByRail.find((r) => r.rail === "fake")!.amountMinor).toBe(tot.cashInMinor);
    // paid 2000 - 100 released - 1900 recognised: this order leaves no deferred revenue.
    const db0 = cur(before, CUR);
    expect(a.closingDeferredRevenueMinor - a.openingDeferredRevenueMinor).toBe(db0 ? db0.closingDeferredRevenueMinor - db0.openingDeferredRevenueMinor : 0);
    expect(a.days).toHaveLength(1);
    expect(a.days[0]!.date).toBe(today());
    expect(a.days[0]!.deferredRevenueMinor).toBe(a.closingDeferredRevenueMinor);
    const pend = after.refundsPending.find((p) => p.currency === CUR)!;
    expect(pend.count - pend0.count).toBe(1);
    expect(pend.amountMinor - pend0.amountMinor).toBe(300);
  });

  it("multi-currency history on past days (large-magnitude second currency) gives exact per-day and total figures", async () => {
    const t = await token(["ledger:read"]);
    const U = randCur();
    let I = randCur();
    while (I === U) I = randCur();

    // USD: day 1 two orders delivered (1000 + 3000 incl. delivery), day 2 one order (2001) with a 200 post-delivery refund and 50 fee.
    const [o1, o2, o3] = [await mkOrder(1_000, U), await mkOrder(3_000, U), await mkOrder(2_001, U)];
    const [d1, d2, d3] = [await mkDelivery(o1.id, 0, U), await mkDelivery(o2.id, 0, U), await mkDelivery(o3.id, 0, U)];
    await backdated("2025-03-10T08:00:00Z", U, { type: "delivery", id: d1.id }, [["2010", 1_000n, 0n], ["4000", 0n, 900n], ["4010", 0n, 100n]]);
    await backdated("2025-03-10T23:59:59Z", U, { type: "delivery", id: d2.id }, [["2010", 3_000n, 0n], ["4000", 0n, 3_000n]]);
    await backdated("2025-03-11T00:00:00Z", U, { type: "delivery", id: d3.id }, [["2010", 2_001n, 0n], ["4000", 0n, 2_001n]]);
    await backdated("2025-03-11T10:00:00Z", U, { type: "refund", id: "cfo-r1" }, [["4200", 200n, 0n], ["1005", 0n, 200n]]);
    await backdated("2025-03-11T11:00:00Z", U, { type: "payment", id: "cfo-f1" }, [["6010", 50n, 0n], ["1005", 0n, 50n]]);
    // Deferred revenue: 6001 paid on day 0 (before the range), recognised 1000 + 3000 + 2001 in range.
    await backdated("2025-03-09T12:00:00Z", U, { type: "payment", id: "cfo-p0" }, [["1005", 6_001n, 0n], ["2010", 0n, 6_001n]]);
    // A second currency with large amounts has its own bucket (random codes, not a real zero-decimal currency).
    const oi = await mkOrder(5_000_000, I);
    const di = await mkDelivery(oi.id, 0, I);
    await backdated("2025-03-01T09:00:00Z", I, { type: "payment", id: "cfo-p1" }, [["1005", 10_000_000n, 0n], ["2010", 0n, 10_000_000n]]);
    await backdated("2025-03-10T09:00:00Z", I, { type: "delivery", id: di.id }, [["2010", 5_000_000n, 0n], ["4000", 0n, 5_000_000n]]);
    await backdated("2025-03-11T09:00:00Z", I, { type: "refund", id: "cfo-r2" }, [["4200", 1_000_001n, 0n], ["1005", 0n, 1_000_001n]]);

    const r = await report(t, "2025-03-10", "2025-03-11");
    expect(r.currencies.map((c) => c.currency).filter((c) => c === I || c === U)).toEqual([I, U].sort());

    const usd = cur(r, U)!;
    expect(usd.openingDeferredRevenueMinor).toBe(6_001);
    expect(usd.days.map((x) => x.date)).toEqual(["2025-03-10", "2025-03-11"]);
    expect(usd.days[0]).toMatchObject({ grossSalesMinor: 4_000, refundsMinor: 0, netRevenueMinor: 4_000, orders: 2, aovMinor: 2_000, paymentFeesMinor: 0, cashInMinor: 0, deferredRevenueMinor: 2_001 });
    expect(usd.days[1]).toMatchObject({ grossSalesMinor: 2_001, refundsMinor: 200, refundsBeforeDeliveryMinor: 0, netRevenueMinor: 1_801, orders: 1, aovMinor: 1_801, paymentFeesMinor: 50, deferredRevenueMinor: 0 });
    expect(usd.totals).toMatchObject({ grossSalesMinor: 6_001, refundsMinor: 200, netRevenueMinor: 5_801, orders: 3, aovMinor: 1_934, paymentFeesMinor: 50, cashInMinor: 0, cashInByRail: [] }); // net 5801/3 = 1933.67
    expect(usd.closingDeferredRevenueMinor).toBe(0);

    const irr = cur(r, I)!;
    expect(irr.days.map((x) => x.date)).toEqual(["2025-03-10", "2025-03-11"]);
    expect(irr.days[0]).toMatchObject({ grossSalesMinor: 5_000_000, orders: 1, aovMinor: 5_000_000 });
    expect(irr.days[1]).toMatchObject({ grossSalesMinor: 0, refundsMinor: 1_000_001, netRevenueMinor: -1_000_001, orders: 0, aovMinor: 0 });
    expect(irr.totals).toMatchObject({ grossSalesMinor: 5_000_000, refundsMinor: 1_000_001, netRevenueMinor: 3_999_999, orders: 1, aovMinor: 3_999_999 });

    // A narrower range moves the opening balance and excludes other days.
    const one = await report(t, "2025-03-11", "2025-03-11");
    expect(cur(one, U)!.openingDeferredRevenueMinor).toBe(2_001);
    expect(cur(one, U)!.totals).toMatchObject({ grossSalesMinor: 2_001, orders: 1 });
  });

  it("a refunded orphan capture (order cancelled before the capture landed) is not a customer refund before delivery", async () => {
    const t = await token(["ledger:read"]);
    const CUR = randCur();
    const before = await report(t, today(), today());
    const b = cur(before, CUR)?.totals as Record<string, number> | undefined;
    const b0 = (k: string) => b?.[k] ?? 0;

    const order = await mkOrder(1_500, CUR);
    const { intent } = await createPaymentIntent(db, rails, { orderId: order.id });
    await db.update(orders).set({ state: "cancelled" }).where(eq(orders.id, order.id));
    const out = await db.transaction((tx) => recordCapture(tx, { rail: intent.rail, intentId: intent.id, providerPaymentId: `FAKECAP-cfo-orph-${RUN}`, amount: { amountMinor: 1_500n, currency: CUR }, fee: null, raw: {} }));
    expect(out.orphan).toBe(true);
    await refundOrphanCapture(db, rails, out);

    const [rf] = await db.select().from(refunds).where(eq(refunds.orderId, order.id));
    expect(rf!.state).toBe("succeeded");
    expect(rf!.idempotencyKey).toBe(`${rf!.paymentId}:orphan:${rf!.paymentId}`);
    const afterRep = cur(await report(t, today(), today()), CUR)!;
    expect(afterRep.closingDeferredRevenueMinor - (cur(before, CUR)?.closingDeferredRevenueMinor ?? 0)).toBe(0);
    const after = afterRep.totals as unknown as Totals;
    expect(after.refundsBeforeDeliveryMinor - b0("refundsBeforeDeliveryMinor")).toBe(0);
    expect(after.refundsMinor - b0("refundsMinor")).toBe(0);
    expect(after.cashInMinor - b0("cashInMinor")).toBe(1_500);
  });

  it("an empty range returns no currencies", async () => {
    const t = await token(["ledger:read"]);
    const r = await report(t, "2000-01-01", "2000-01-31");
    expect(r.currencies).toEqual([]);
    expect(r.from).toBe("2000-01-01");
  });

  it("validates the range and enforces ledger:read (ops gets 403, finance gets 200)", async () => {
    const t = await token(["ledger:read"]);
    for (const q of ["from=2025-03-11&to=2025-03-10", "from=2025-02-30&to=2025-03-01", "from=2024-01-01&to=2025-03-01", "from=x&to=y"]) {
      expect((await app.inject({ url: `/v1/ledger/cfo-daily?${q}`, headers: bearer(t) })).statusCode).toBe(400);
    }
    const ops = await token(ROLE_PERMISSIONS.ops);
    expect((await app.inject({ url: "/v1/ledger/cfo-daily?from=2025-03-10&to=2025-03-11", headers: bearer(ops) })).statusCode).toBe(403);
    const fin = await token(ROLE_PERMISSIONS.finance);
    expect((await app.inject({ url: "/v1/ledger/cfo-daily?from=2025-03-10&to=2025-03-11", headers: bearer(fin) })).statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/ledger/cfo-daily?from=2025-03-10&to=2025-03-11" })).statusCode).toBe(401);
  });
});
