import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, createDb, orders, refunds, runMigrations, users } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { RailError } from "../src/payments/rail.js";
import { Rails } from "../src/payments/rails.js";
import { capturePayment, createPaymentIntent, reconcilePendingRefunds, refundPayment } from "../src/payments/service.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping refund tests:", (err as Error).message);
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

describe.skipIf(!available)("refund edge cases", () => {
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
    const [u] = await db.insert(users).values({ email: `refunds-${RUN}@example.com` }).returning();
    userId = u!.id;
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  async function paid(total: number) {
    const [o] = await db.insert(orders).values({ ref: `SR-RF-${RUN}-${++seq}`, userId, currency: "USD", subtotalMinor: BigInt(total), totalMinor: BigInt(total) }).returning();
    const { intent } = await createPaymentIntent(db, rails, { orderId: o!.id });
    return { order: o!, payment: (await capturePayment(db, rails, { intentId: intent.id })).payment! };
  }
  const entriesOf = async (refundId: string) =>
    Number(((await db.execute(sql`select count(*)::int as n from journal_entries where posting_key like ${`refund:${refundId}:%`}`)).rows[0] as { n: number }).n);
  const totalEntries = async () => Number(((await db.execute(sql`select count(*)::int as n from journal_entries`)).rows[0] as { n: number }).n);
  async function token(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return t.token;
  }

  it("a refund declined at the rail ends failed with no ledger movement", async () => {
    const { payment } = await paid(2_000);
    const before = await totalEntries();
    fake.failNext("refund", new RailError("declined", "no"));
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 2_000n, reason: "declined", idempotencyKey: `rf-decl-${RUN}` })).rejects.toMatchObject({ code: "refund_declined" });
    const rows = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.state).toBe("failed");
    expect(await entriesOf(rows[0]!.id)).toBe(0);
    expect(await totalEntries()).toBe(before);
  });

  it("a pending refund settled later by reconcilePendingRefunds posts exactly one journal entry", async () => {
    const { payment } = await paid(3_000);
    fake.failNext("refund", new RailError("transient", "timeout"));
    await expect(refundPayment(db, rails, { paymentId: payment.id, amountMinor: 1_200n, reason: "slow", idempotencyKey: `rf-pend-${RUN}` })).rejects.toMatchObject({ code: "refund_pending" });
    const [pending] = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    expect(pending!.state).toBe("pending");
    expect(await entriesOf(pending!.id)).toBe(0);
    await reconcilePendingRefunds(db, rails, { olderThanMs: -1 });
    await reconcilePendingRefunds(db, rails, { olderThanMs: -1 });
    const [done] = await db.select().from(refunds).where(eq(refunds.id, pending!.id));
    expect(done!.state).toBe("succeeded");
    expect(await entriesOf(pending!.id)).toBe(1);
  });

  it("a refund above the remaining amount is rejected by the route and by the database trigger", async () => {
    const { order, payment } = await paid(1_000);
    const t = await token(["payments:refund", "payments:read"]);
    const url = `/v1/payments/${payment.id}/refunds`;
    const ok = await app.inject({ method: "POST", url, headers: { ...bearer(t), "idempotency-key": `rf-cap-a-${RUN}` }, payload: { amountMinor: 600, reason: "part" } });
    expect(ok.statusCode).toBe(200);
    const over = await app.inject({ method: "POST", url, headers: { ...bearer(t), "idempotency-key": `rf-cap-b-${RUN}` }, payload: { amountMinor: 401, reason: "over" } });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe("refund_exceeds_payment");
    // bypassing the service: the trigger refuses the row itself
    await expect(
      db.insert(refunds).values({ paymentId: payment.id, orderId: order.id, rail: "fake", state: "pending", amountMinor: 401n, currency: "USD", reason: "direct", idempotencyKey: `rf-cap-direct-${RUN}` }),
    ).rejects.toSatisfy((e: Error) => /exceed payment amount/.test(`${e.message} ${(e.cause as Error | undefined)?.message ?? ""}`));
    expect(await db.select().from(refunds).where(eq(refunds.paymentId, payment.id))).toHaveLength(1);
  });

  it("re-using an Idempotency-Key with a different body is a 409", async () => {
    const { payment } = await paid(2_000);
    const t = await token(["payments:refund", "payments:read"]);
    const url = `/v1/payments/${payment.id}/refunds`;
    const h = { ...bearer(t), "idempotency-key": `rf-idem-${RUN}` };
    expect((await app.inject({ method: "POST", url, headers: h, payload: { amountMinor: 500, reason: "first" } })).statusCode).toBe(200);
    const clash = await app.inject({ method: "POST", url, headers: h, payload: { amountMinor: 700, reason: "first" } });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().code).toBe("idempotency_conflict");
    expect(await db.select().from(refunds).where(eq(refunds.paymentId, payment.id))).toHaveLength(1);
  });
});
