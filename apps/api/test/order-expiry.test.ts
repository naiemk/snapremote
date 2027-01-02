import { delegateCreator } from "./delegate.js";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { addresses, apiTokens, auditLog, countries, createDb, cryptoInvoices, recipients, subscriptionCycles, subscriptions, orderEvents, orders, paymentIntents, payments, refunds, runMigrations, users } from "@snapremote/db";
import { and, eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { handleWebhookEvent, capturePayment, createPaymentIntent, netPaidMinor, recordCapture, refundOrphanCapture } from "../src/payments/service.js";
import { loadOrderExpirySettings, sweepExpiredOrders } from "../src/orders/expiry.js";
import { assertCheckoutCompliance, saveComplianceSettings, DEFAULT_COMPLIANCE } from "../src/compliance/service.js";
import { issueWalletCredit, payOrderFromWallet } from "../src/wallet/service.js";
import { money } from "@snapremote/money";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping order expiry tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});
const available = Boolean(container ?? externalUrl);

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const RUN = Date.now().toString(36);

describe.skipIf(!available)("unpaid order expiry sweeper", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let rails: Rails;
  let userId: string;
  let seq = 0;

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    rails = new Rails([new FakeRail({ webhookSecret: "fake-secret" })], "fake");
    app = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: true, rateLimit: false, rails });
    const [u] = await db.insert(users).values({ email: `expiry-${RUN}@example.com` }).returning();
    userId = u!.id;
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  async function mk(opts: { total?: number; ageHours?: number; state?: "draft" | "awaiting_payment"; hold?: boolean; withIntent?: boolean; liveIntent?: boolean; currency?: string } = {}) {
    const total = opts.total ?? 2_000;
    const [o] = await db.insert(orders).values({ ref: `SR-EX-${RUN}-${++seq}`, userId, currency: opts.currency ?? "USD", subtotalMinor: BigInt(total), totalMinor: BigInt(total), complianceHold: opts.hold ?? false }).returning();
    let intentId: string | null = null;
    if (opts.withIntent || opts.state === "awaiting_payment") intentId = (await createPaymentIntent(db, rails, { orderId: o!.id })).intent.id;
    // An intent is "live" until its expires_at passes; stale test orders carry an already-lapsed one unless liveIntent is set.
    if (intentId) await db.update(paymentIntents).set({ expiresAt: new Date(Date.now() + (opts.liveIntent ? 3_600_000 : -3_600_000)) }).where(eq(paymentIntents.id, intentId));
    await db.update(orders).set({ createdAt: new Date(Date.now() - (opts.ageHours ?? 72) * 3_600_000) }).where(eq(orders.id, o!.id));
    return { id: o!.id, intentId };
  }
  const stateOf = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!;
  async function token(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, createdBy: await delegateCreator(db) });
    return t.token;
  }

  it("expires stale draft and awaiting_payment orders, closes intents and audits as system", async () => {
    const draft = await mk({});
    const awaiting = await mk({ state: "awaiting_payment" });
    const r = await sweepExpiredOrders(db);
    expect(r.expired).toBeGreaterThanOrEqual(2);
    for (const o of [draft, awaiting]) {
      const row = await stateOf(o.id);
      expect(row.state).toBe("expired");
      const [ev] = await db.select().from(orderEvents).where(and(eq(orderEvents.orderId, o.id), eq(orderEvents.toState, "expired")));
      expect(ev!.actorType).toBe("system");
      const [a] = await db.select().from(auditLog).where(and(eq(auditLog.action, "order.expire"), eq(auditLog.entityId, o.id)));
      expect(a!.actorType).toBe("system");
    }
    const [i] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, awaiting.intentId!));
    expect(i!.state).toBe("expired");
  });

  it("leaves recent and paid orders alone, and a second run changes nothing", async () => {
    const recent = await mk({ ageHours: 1, state: "awaiting_payment" });
    const paid = await mk({ withIntent: true });
    await capturePayment(db, rails, { intentId: paid.intentId! });
    await db.update(orders).set({ createdAt: new Date(Date.now() - 100 * 3_600_000) }).where(eq(orders.id, paid.id));
    expect((await stateOf(paid.id)).state).toBe("paid");
    await sweepExpiredOrders(db);
    expect((await stateOf(recent.id)).state).toBe("awaiting_payment");
    expect((await stateOf(paid.id)).state).toBe("paid");
    expect((await sweepExpiredOrders(db)).expired).toBe(0);
  });

  it("honours the configured TTL (default 48h) and the admin routes read, set and run it", async () => {
    expect((await loadOrderExpirySettings(db)).unpaidOrderTtlHours).toBe(48);
    const t = await token(["orders:read", "orders:write", "countries:write"]);
    const ops = await token(["orders:read", "orders:write"]);
    expect((await app.inject({ method: "PUT", url: "/v1/admin/orders/expiry-settings", headers: bearer(ops), payload: { unpaidOrderTtlHours: 1, reason: "ops must not" } })).statusCode).toBe(403);
    const o = await mk({ ageHours: 10, state: "awaiting_payment" });
    const put = await app.inject({ method: "PUT", url: "/v1/admin/orders/expiry-settings", headers: bearer(t), payload: { unpaidOrderTtlHours: 6, reason: "shorter ttl" } });
    expect(put.statusCode).toBe(200);
    expect(put.json().unpaidOrderTtlHours).toBe(6);
    expect((await app.inject({ method: "GET", url: "/v1/admin/orders/expiry-settings", headers: bearer(t) })).json().unpaidOrderTtlHours).toBe(6);
    const run = await app.inject({ method: "POST", url: "/v1/admin/orders/expiry-sweep", headers: { ...bearer(t), "idempotency-key": `sweep-${RUN}-a` }, payload: {} });
    expect(run.statusCode).toBe(200);
    expect(run.json().expired).toBeGreaterThanOrEqual(1);
    expect((await stateOf(o.id)).state).toBe("expired");
    const again = await app.inject({ method: "POST", url: "/v1/admin/orders/expiry-sweep", headers: { ...bearer(t), "idempotency-key": `sweep-${RUN}-b` }, payload: {} });
    expect(again.json().expired).toBe(0);
    await app.inject({ method: "PUT", url: "/v1/admin/orders/expiry-settings", headers: bearer(t), payload: { unpaidOrderTtlHours: 48, reason: "restore default" } });
  });

  it("pay after expire: the buyer cannot pay, and a capture that still lands is refunded in full with balanced books", async () => {
    const o = await mk({ state: "awaiting_payment" });
    await sweepExpiredOrders(db);
    expect((await stateOf(o.id)).state).toBe("expired");
    await expect(createPaymentIntent(db, rails, { orderId: o.id })).rejects.toMatchObject({ code: "order_not_payable" });
    await expect(capturePayment(db, rails, { intentId: o.intentId! })).rejects.toMatchObject({ code: "intent_closed" });
    // The provider captured anyway (webhook / crypto path): booked, then refunded through the orphan path.
    const out = await db.transaction((tx) => recordCapture(tx, { rail: "fake", intentId: o.intentId!, providerPaymentId: `late-${RUN}-${seq}`, amount: money(2_000n, "USD"), fee: null, raw: {} }));
    expect(out.orphan).toBe(true);
    await refundOrphanCapture(db, rails, out);
    expect((await stateOf(o.id)).state).toBe("expired");
    const rs = await db.select().from(refunds).where(eq(refunds.orderId, o.id));
    expect(rs).toHaveLength(1);
    expect(rs[0]!.state).toBe("succeeded");
    expect(rs[0]!.amountMinor).toBe(2_000n);
    expect(await netPaidMinor(db, o.id)).toBe(0n);
    const bad = await db.execute(sql`select e.id from journal_entries e join journal_lines l on l.entry_id = e.id where e.posting_key like ${`%${out.payment!.id}%`} group by e.id having sum(l.debit_minor) <> sum(l.credit_minor)`);
    expect(bad.rows).toHaveLength(0);
  });

  it("a late capture through the webhook on an expired order is refunded in full with balanced journal entries", async () => {
    const o = await mk({ state: "awaiting_payment" });
    await sweepExpiredOrders(db);
    expect((await stateOf(o.id)).state).toBe("expired");
    const [intent] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, o.intentId!));
    const pid = `late-wh-${RUN}-${seq}`;
    const r = await handleWebhookEvent(db, "fake", { kind: "capture_completed", eventId: `ev-${pid}`, providerId: intent!.providerId, providerPaymentId: pid, amount: money(2_000n, "USD"), fee: null, raw: {} }, undefined, rails);
    expect(r).toBe("captured");
    const rs = await db.select().from(refunds).where(eq(refunds.orderId, o.id));
    expect(rs).toHaveLength(1);
    expect(rs[0]!.state).toBe("succeeded");
    expect(rs[0]!.amountMinor).toBe(2_000n);
    expect((await stateOf(o.id)).state).toBe("expired");
    expect(await netPaidMinor(db, o.id)).toBe(0n);
    const [p] = await db.select().from(payments).where(eq(payments.orderId, o.id));
    const bad = await db.execute(sql`select e.id from journal_entries e join journal_lines l on l.entry_id = e.id where e.posting_key like ${`%${p!.id}%`} or e.posting_key like ${`%${rs[0]!.id}%`} group by e.id having sum(l.debit_minor) <> sum(l.credit_minor)`);
    expect(bad.rows).toHaveLength(0);
  });

  it("an old order with a committed partial wallet payment is not expired", async () => {
    const o = await mk({ state: "awaiting_payment" });
    await issueWalletCredit(db, { userId, currency: "USD", amountMinor: 500n, reason: "test", kind: "promo", expiresAt: new Date(Date.now() + 86_400_000), idempotencyKey: `cr-${RUN}-${seq}`, actor: null });
    const w = await payOrderFromWallet(db, { userId, orderId: o.id, amountMinor: 500n, idempotencyKey: `pay-${RUN}-${seq}` });
    expect(w.paidMinor).toBe(500n);
    expect(w.orderState).not.toBe("paid");
    const warned: unknown[] = [];
    await sweepExpiredOrders(db, { log: { warn: ((...a: unknown[]) => warned.push(a)) as never } });
    expect((await stateOf(o.id)).state).not.toBe("expired");
    expect(warned.length).toBeGreaterThanOrEqual(1);
  });

  it("skips orders with a live intent, subscription cycle orders and compliance-held orders", async () => {
    const live = await mk({ state: "awaiting_payment", liveIntent: true });
    const held = await mk({ hold: true });
    const cyc = await mk({});
    await db.insert(countries).values({ code: "ZZ", addressSchema: {} }).onConflictDoNothing();
    const [rec] = await db.insert(recipients).values({ userId, name: "R", countryCode: "ZZ" } as never).returning();
    const [addr] = await db.insert(addresses).values({ recipientId: rec!.id, countryCode: "ZZ", fields: {} } as never).returning();
    const [sub] = await db.insert(subscriptions).values({ userId, recipientId: rec!.id, addressId: addr!.id, cadence: "weekly", nextDate: "2030-01-01" } as never).returning();
    await db.insert(subscriptionCycles).values({ subscriptionId: sub!.id, cycleDate: "2030-01-01", status: "ordered", orderId: cyc.id });
    await sweepExpiredOrders(db);
    for (const x of [live, held, cyc]) expect((await stateOf(x.id)).state).not.toBe("expired");
    expect((await stateOf(held.id)).complianceHold).toBe(true);
    // once the live intent lapses, the order expires
    await db.update(paymentIntents).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(paymentIntents.id, live.intentId!));
    await sweepExpiredOrders(db);
    expect((await stateOf(live.id)).state).toBe("expired");
  });

  it("expires open crypto invoices of the order", async () => {
    const o = await mk({});
    const [i] = await db.insert(paymentIntents).values({ orderId: o.id, rail: "crypto", state: "pending", amountMinor: 2_000n, currency: "USD", providerId: `cr-${RUN}-${seq}`, idempotencyKey: `cri-${RUN}-${seq}`, expiresAt: new Date(Date.now() - 1000) }).returning();
    const [inv] = await db.insert(cryptoInvoices).values({ providerId: `inv-${RUN}-${seq}`, intentId: i!.id, userId, currency: "USD", amountMinor: 2_000n, asset: "USDT", network: "tron", address: "T-addr", hostedUrl: "https://x.invalid", assetAmount: "20", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    await sweepExpiredOrders(db);
    expect((await stateOf(o.id)).state).toBe("expired");
    const [after] = await db.select().from(cryptoInvoices).where(eq(cryptoInvoices.id, inv!.id));
    expect(after!.state).toBe("expired");
    const [ai] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, i!.id));
    expect(ai!.state).toBe("expired");
  });

  it("concurrent sweep and capture never leave an order both paid and expired", async () => {
    for (let i = 0; i < 6; i++) {
      const o = await mk({ state: "awaiting_payment" });
      await Promise.allSettled([sweepExpiredOrders(db), capturePayment(db, rails, { intentId: o.intentId! })]);
      const row = await stateOf(o.id);
      const net = await netPaidMinor(db, o.id);
      const [p] = await db.select().from(payments).where(eq(payments.orderId, o.id));
      if (row.state === "paid") {
        expect(net).toBe(2_000n);
        expect(row.paidAt).not.toBeNull();
      } else {
        expect(row.state).toBe("expired");
        expect(row.paidAt).toBeNull();
        // a capture that raced in after expiry was refunded as an orphan
        if (p) {
          await refundOrphanCapture(db, rails, { payment: p, pending: false, replayed: false, orphan: true });
          expect(await netPaidMinor(db, o.id)).toBe(0n);
        }
      }
    }
  });

  it("the sweeper skips an order whose row is locked by a payer, then expires it once released", async () => {
    const o = await mk({ state: "awaiting_payment" });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const locked = db.transaction(async (tx) => {
      await tx.select().from(orders).where(eq(orders.id, o.id)).for("update");
      await held;
    });
    await new Promise((r) => setTimeout(r, 200));
    await sweepExpiredOrders(db);
    expect((await stateOf(o.id)).state).toBe("awaiting_payment");
    release();
    await locked;
    await sweepExpiredOrders(db);
    expect((await stateOf(o.id)).state).toBe("expired");
  });

  it("expired orders no longer count toward the buyer's period limit", async () => {
    const cur = "EUR";
    await saveComplianceSettings(db, { ...DEFAULT_COMPLIANCE, perBuyerPeriodMinor: { [cur]: 5_000 } });
    const [lim] = await db.insert(users).values({ email: `expiry-lim-${RUN}@example.com` }).returning();
    const body = { currency: cur, totalMinor: 3_000, deliveries: [] };
    const [o] = await db.insert(orders).values({ ref: `SR-EX-${RUN}-lim`, userId: lim!.id, currency: cur, subtotalMinor: 3_000n, totalMinor: 3_000n }).returning();
    await expect(db.transaction((tx) => assertCheckoutCompliance(tx, lim!.id, body, new Map()))).rejects.toMatchObject({ code: "period_limit_exceeded" });
    await db.update(orders).set({ createdAt: new Date(Date.now() - 72 * 3_600_000) }).where(eq(orders.id, o!.id));
    await sweepExpiredOrders(db);
    expect((await stateOf(o!.id)).state).toBe("expired");
    await db.transaction((tx) => assertCheckoutCompliance(tx, lim!.id, body, new Map()));
    await saveComplianceSettings(db, DEFAULT_COMPLIANCE);
  });
});
