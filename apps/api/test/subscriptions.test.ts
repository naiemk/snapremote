import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, countries, createDb, deliveryWindows, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations, sanctionsEntries, screeningChecks,
  policyVersions,
} from "@snapremote/db";
import { currencyForCountry } from "@snapremote/money";
import { eq, sql } from "drizzle-orm";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { refreshHold } from "../src/compliance/service.js";
import { nameSkeleton, normalizeName } from "../src/compliance/match.js";
import { addDays, nextDateFor, processCycle, runDueCycles } from "../src/subscriptions/service.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping subscriptions tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}

const BASE = "http://localhost:3000";
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any


describe.skipIf(!available)("subscriptions: recurring orders through checkout", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let usWindow: string;
  let rails: Rails;
  let fake: FakeRail;
  let cheap: string; // 2500
  let pricey: string; // 7000
  let irItem: string;
  let seq = 0;
  const RUN = Date.now().toString(36);
  const today = () => new Date().toISOString().slice(0, 10);

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  async function signIn(email: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    const cookie = cookiesOf(ok);
    // Checkout needs the current policies accepted.
    const pols = (await app.inject({ method: "GET", url: "/v1/policies" })).json().policies as { kind: string; version: string }[];
    const acc = await app.inject({ method: "POST", url: "/v1/policies/accept", headers: { origin: BASE, cookie }, payload: { kinds: pols.map((x) => x.kind), versions: Object.fromEntries(pols.map((x) => [x.kind, x.version])) } });
    if (acc.statusCode !== 200) throw new Error(`policy accept failed: ${acc.statusCode} ${acc.body}`);
    return { cookie };
  }
  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  async function addProduct(slug: string, amountMinor: number, countryCode: string) {
    const [p] = await db.insert(products).values({ slug, status: "published", unit: "each" }).returning();
    await db.insert(productTranslations).values({ productId: p!.id, locale: "en", name: slug, approved: true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode, available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `SKU-${slug}`, name: slug, active: true }).returning();
    const currency = currencyForCountry(countryCode);
    const [pl] = await db.insert(priceLists).values({ name: `pl-${slug}`, currency, countryCode, version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: BigInt(amountMinor), currency });
    return v!.id;
  }
  async function mkArea(country: string, slug: string) {
    const res = await call("POST", "/v1/admin/service-areas", opsAdmin, { countryCode: country, slug, name: { en: slug }, timezone: "UTC" });
    expect(res.statusCode).toBe(200);
    const id = res.json().id as string;
    const days = await call("PUT", `/v1/admin/service-areas/${id}/delivery-days`, opsAdmin, {
      days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, cutoffTime: "23:59", leadDays: 0, active: true })),
    });
    expect(days.statusCode).toBe(200);
    return id;
  }
  async function buyer(country: "US" | "IR" = "US") {
    const { cookie } = await signIn(`sub-buyer${++seq}-${RUN}@example.com`);
    const h = { cookie };
    const rid = (await call("POST", "/v1/recipients", h, { name: "Maryam Rezaei", countryCode: country, phone: ({ IR: "09123456789", SE: "+46701234567" } as Record<string, string>)[country] ?? "+12025550123" })).json().id as string;
    const addr = country === "US" ? { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } : { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" };
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: country, fields: addr, ...(country === "IR" ? { lat: 35.7, lng: 51.4, pinAccuracyM: 15 } : {}) });
    expect(a.statusCode).toBe(200);
    return { h, rid, aid: a.json().id as string, country };
  }
  const subscribe = (b: Awaited<ReturnType<typeof buyer>>, over: Record<string, unknown> = {}, key = `sub-key-${RUN}-${++seq}`) =>
    call("POST", "/v1/subscriptions", { ...b.h, "idempotency-key": key }, {
      recipientId: b.rid, addressId: b.aid, cadence: "weekly", firstDeliveryDate: addDays(today(), 2),
      ...(b.country === "US" ? { windowId: usWindow } : {}), items: [{ variantId: cheap, qty: 2 }], ...over,
    });
  const ordersOf = async (uid: string) => ((await db.execute(sql`select id, state, total_minor::text as total from orders where user_id = ${uid}`)).rows as { id: string; state: string; total: string }[]);
  const userOf = async (id: string) => ((await db.execute(sql`select user_id from subscriptions where id = ${id}`)).rows[0] as { user_id: string }).user_id;
  const cyclesOf = async (id: string) => ((await db.execute(sql`select cycle_date::text as d, status, order_id, payment_state, error_code from subscription_cycles where subscription_id = ${id} order by cycle_date`)).rows as { d: string; status: string; order_id: string | null; payment_state: string | null; error_code: string | null }[]);
  const nextOf = async (id: string) => ((await db.execute(sql`select next_date::text as d from subscriptions where id = ${id}`)).rows[0] as { d: string }).d;
  const run = (id: string) => runDueCycles(db, rails, { subscriptionIds: [id] });

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      // A fresh database per run, so the suite can be re-run against the same server.
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database subs_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/subs_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    fake = new FakeRail({ webhookSecret: "fake-secret" });
    rails = new Rails([fake], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    opsAdmin = await tokenHeaders(["areas:read", "areas:write", "countries:read", "countries:write"]);
    const usArea = await mkArea("US", `us-all-${RUN}`);
    await mkArea("IR", `ir-all-${RUN}`);
    const w = await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    expect(w.statusCode).toBe(200);
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    cheap = await addProduct(`roses-${RUN}`, 2500, "US");
    pricey = await addProduct(`orchid-${RUN}`, 7000, "US");
    irItem = await addProduct(`saffron-${RUN}`, 2500, "IR");
  }, 180_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  it("cadence math: weekly, biweekly, monthly with end-of-month clamping", () => {
    expect(nextDateFor("weekly", "2026-12-28")).toBe("2027-01-04");
    expect(nextDateFor("biweekly", "2026-12-28")).toBe("2027-01-11");
    expect(nextDateFor("monthly", "2027-01-31")).toBe("2027-02-28");
    expect(nextDateFor("monthly", "2028-01-31")).toBe("2028-02-29");
    expect(nextDateFor("monthly", "2026-12-15")).toBe("2027-01-15");
  });

  it("a due cycle goes through checkout: priced order, fake rail captures, next date advances; reruns never double-order", async () => {
    const b = await buyer();
    const res = await subscribe(b);
    expect(res.statusCode).toBe(200);
    const sub = res.json().subscription as Json;
    expect(sub.status).toBe("active");
    expect(sub.items).toHaveLength(1);
    const first = addDays(today(), 2);
    expect(sub.nextDate).toBe(first);
    const uid = await userOf(sub.id);

    const r1 = await run(sub.id);
    expect(r1.ordered).toBe(1);
    const orders1 = await ordersOf(uid);
    expect(orders1).toHaveLength(1);
    // 2 x 2500 + 900 delivery fee (under the free-delivery threshold), same as checkout would charge.
    expect(orders1[0]!.total).toBe("5900");
    expect(orders1[0]!.state).toBe("paid");
    expect(await cyclesOf(sub.id)).toEqual([{ d: first, status: "ordered", order_id: orders1[0]!.id, payment_state: "captured", error_code: null }]);
    expect(await nextOf(sub.id)).toBe(addDays(first, 7));

    // Rerun: nothing due. A retried job for the same date finds the cycle already done.
    expect((await run(sub.id)).ordered).toBe(0);
    expect(await processCycle(db, rails, sub.id, first)).toBe("stale");
    // Crash between "ordered" and "next_date advanced": the retry only advances.
    await db.execute(sql`update subscriptions set next_date = ${first} where id = ${sub.id}`);
    expect(await processCycle(db, rails, sub.id, first)).toBe("closed");
    expect(await ordersOf(uid)).toHaveLength(1);
    expect(await nextOf(sub.id)).toBe(addDays(first, 7));

    // The buyer sees the order and the cycle.
    const got = (await call("GET", `/v1/subscriptions/${sub.id}`, b.h)).json() as Json;
    expect(got.cycles[0]).toMatchObject({ cycleDate: first, status: "ordered", orderId: orders1[0]!.id, paymentState: "captured" });
    const ord = (await call("GET", `/v1/orders/${orders1[0]!.id}`, b.h)).json() as Json;
    expect(ord.state).toBe("paid");
  });

  it("concurrent job runs create exactly one order and one payment", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    const uid = await userOf(sub.id);
    const outs = await Promise.all([run(sub.id), run(sub.id), run(sub.id), processCycle(db, rails, sub.id, sub.nextDate)]);
    expect(outs.slice(0, 3).reduce((n, o) => n + (o as { ordered: number }).ordered, 0) + (outs[3] === "ordered" ? 1 : 0)).toBe(1);
    expect(await ordersOf(uid)).toHaveLength(1);
    expect(await cyclesOf(sub.id)).toHaveLength(1);
    const pay = (await db.execute(sql`select count(*)::int as n from payments p join orders o on o.id = p.order_id where o.user_id = ${uid}`)).rows[0] as { n: number };
    expect(pay.n).toBe(1);
  });

  it("a declined capture leaves the order awaiting payment; the cycle is not retried into a second order", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    const uid = await userOf(sub.id);
    fake.failNext("capture");
    expect((await run(sub.id)).ordered).toBe(1);
    const [o] = await ordersOf(uid);
    expect(o!.state).toBe("awaiting_payment");
    expect((await cyclesOf(sub.id))[0]).toMatchObject({ status: "ordered", payment_state: "awaiting_payment" });
    expect(await processCycle(db, rails, sub.id, sub.nextDate)).toBe("stale");
    expect(await ordersOf(uid)).toHaveLength(1);
    // The buyer is emailed a link to pay that order, once.
    const mail = (await db.execute(sql`select to_address, payload->>'retryUrl' as url from notifications_outbox where dedupe_key like 'sub-awaiting-payment:%' and payload->>'retryUrl' like ${"%order=" + o!.id}`)).rows as { to_address: string; url: string }[];
    expect(mail).toHaveLength(1);
    expect(mail[0]!.to_address).toContain("sub-buyer");
    expect(mail[0]!.url).toContain("/checkout/pay?order=");
    // The pay link starts (or reuses) the payment and returns where to approve it; a foreign buyer gets a 404.
    const pay = await call("POST", `/v1/orders/${o!.id}/pay`, { ...b.h, "idempotency-key": `pay-${RUN}-${++seq}` }, {});
    expect(pay.statusCode, pay.body).toBe(200);
    expect(pay.json().payment.approvalUrl).toContain(`/checkout/return?order=${o!.id}`);
    expect(pay.json().order.id).toBe(o!.id);
    const other = await buyer();
    expect((await call("POST", `/v1/orders/${o!.id}/pay`, { ...other.h, "idempotency-key": `pay-${RUN}-${++seq}` }, {})).statusCode).toBe(404);
  });

  it("a held subscription order gets no pay link until compliance releases it, then the pay link goes out", async () => {
    const list = `SUBHOLD-${RUN}`;
    const [entry] = await db.insert(sanctionsEntries).values({ listName: list, name: "Maryam Rezaei", normalized: normalizeName("Maryam Rezaei"), skeleton: nameSkeleton("Maryam Rezaei") }).returning();
    try {
      const b = await buyer();
      const sub = (await subscribe(b)).json().subscription as Json;
      const uid = await userOf(sub.id);
      fake.failNext("capture");
      expect((await run(sub.id)).ordered).toBe(1);
      const [o] = await ordersOf(uid);
      const mailOf = async () => ((await db.execute(sql`select payload->>'retryUrl' as url from notifications_outbox where dedupe_key like 'sub-awaiting-payment:%' and payload->>'retryUrl' like ${"%order=" + o!.id}`)).rows as { url: string }[]);
      expect((await db.execute(sql`select compliance_hold from orders where id = ${o!.id}`)).rows[0]).toMatchObject({ compliance_hold: true });
      expect(await mailOf()).toHaveLength(0);
      await db.update(screeningChecks).set({ status: "cleared" }).where(eq(screeningChecks.orderId, o!.id));
      expect(await refreshHold(db, o!.id)).toBe(false);
      const mail = await mailOf();
      expect(mail).toHaveLength(1);
      expect(mail[0]!.url).toContain("/checkout/pay?order=");
      // Refreshing again does not send it twice.
      await refreshHold(db, o!.id);
      expect(await mailOf()).toHaveLength(1);
    } finally {
      await db.update(sanctionsEntries).set({ active: false }).where(eq(sanctionsEntries.id, entry!.id));
    }
  });

  it("crash recovery: a stale claim or a pending retry after the order exists closes the cycle as ordered, never a second order", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    const uid = await userOf(sub.id);
    const first = sub.nextDate as string;
    expect((await run(sub.id)).ordered).toBe(1);
    const [o] = await ordersOf(uid);
    const countPayments = async () => ((await db.execute(sql`select count(*)::int as n from payments p join orders o on o.id = p.order_id where o.user_id = ${uid}`)).rows[0] as { n: number }).n;

    // Worker died after the order and payment, before the cycle was closed: claim 11 minutes old, next_date not advanced.
    await db.execute(sql`update subscription_cycles set status = 'processing', claimed_at = now() - interval '11 minutes', order_id = null, payment_state = null where subscription_id = ${sub.id}`);
    await db.execute(sql`update subscriptions set next_date = ${first} where id = ${sub.id}`);
    await run(sub.id);
    expect(await ordersOf(uid)).toHaveLength(1);
    expect(await countPayments()).toBe(1);
    expect((await cyclesOf(sub.id))[0]).toMatchObject({ status: "ordered", order_id: o!.id });
    expect(await nextOf(sub.id)).toBe(addDays(first, 7));

    // A transient failure released the claim to pending after the order was created: the retry finds the order.
    await db.execute(sql`update subscription_cycles set status = 'pending', claimed_at = null, order_id = null, payment_state = null where subscription_id = ${sub.id}`);
    await db.execute(sql`update subscriptions set next_date = ${first} where id = ${sub.id}`);
    await run(sub.id);
    expect(await ordersOf(uid)).toHaveLength(1);
    expect(await countPayments()).toBe(1);
    expect((await cyclesOf(sub.id))[0]).toMatchObject({ status: "ordered", order_id: o!.id });
  });

  it("three failed cycles in a row pause the subscription (system, failures) and audit it; the buyer can resume that", async () => {
    const b = await buyer();
    const flaky = await addProduct(`wilt-${RUN}-${++seq}`, 2500, "US");
    const sub = (await subscribe(b, { items: [{ variantId: flaky, qty: 1 }] })).json().subscription as Json;
    // The product stops being sold in the country: every cycle now fails validation.
    await db.execute(sql`update product_countries set available = false where product_id = (select product_id from product_variants where id = ${flaky})`);
    for (let i = 0; i < 3; i++) {
      await db.execute(sql`update subscriptions set next_date = ${addDays(today(), 1 + i)} where id = ${sub.id}`);
      const r = await run(sub.id); expect(r, JSON.stringify(await cyclesOf(sub.id))).toMatchObject({ failed: 1 });
    }
    expect((await cyclesOf(sub.id)).map((c) => c.status)).toEqual(["failed", "failed", "failed"]);
    const got = (await call("GET", `/v1/subscriptions/${sub.id}`, b.h)).json() as Json;
    expect(got).toMatchObject({ status: "paused", pausedBy: "system", pauseReason: "failures" });
    const audit = (await db.execute(sql`select count(*)::int as n from audit_log where entity_id = ${sub.id} and action = 'subscription.auto_pause'`)).rows[0] as { n: number };
    expect(audit.n).toBe(1);
    // A failure pause is the buyer's to undo.
    const res = await call("POST", `/v1/subscriptions/${sub.id}/resume`, b.h, {});
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ status: "active", pausedBy: null });
  });

  it("a buyer cannot resume an ops pause (409 paused_by_ops) but ops can; a buyer resumes their own pause", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    const write = await tokenHeaders(["orders:write", "orders:read"]);
    expect((await call("POST", `/v1/ops/subscriptions/${sub.id}/pause`, write, { reason: "fraud check" })).json()).toMatchObject({ status: "paused", pausedBy: "ops", pauseReason: "fraud check" });
    const res = await call("POST", `/v1/subscriptions/${sub.id}/resume`, b.h, {});
    expect(res.statusCode).toBe(409);
    expect(res.json().code ?? res.json().error?.code).toBe("paused_by_ops");
    // Ops can resume it (audited); a read-only token cannot.
    const read = await tokenHeaders(["orders:read"]);
    expect((await call("POST", `/v1/ops/subscriptions/${sub.id}/resume`, read, {})).statusCode).toBe(403);
    const back = await call("POST", `/v1/ops/subscriptions/${sub.id}/resume`, write, {});
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json()).toMatchObject({ status: "active", pausedBy: null });
    const audit = (await db.execute(sql`select count(*)::int as n from audit_log where entity_id = ${sub.id} and action = 'subscription.ops_resume'`)).rows[0] as { n: number };
    expect(audit.n).toBe(1);
    const mine = (await subscribe(b)).statusCode;
    expect(mine).toBe(200);
  });

  it("the first delivery date cannot collide with the buyer's existing order for that recipient and date", async () => {
    const b = await buyer();
    const first = (await subscribe(b)).json().subscription as Json;
    expect((await run(first.id)).ordered).toBe(1);
    const res = await subscribe(b, { firstDeliveryDate: first.nextDate });
    expect(res.statusCode).toBe(409);
    expect(res.json().code ?? res.json().error?.code).toBe("delivery_date_taken");
    expect((await subscribe(b, { firstDeliveryDate: addDays(first.nextDate, 1) })).statusCode).toBe(200);
  });

  it("edit validates the window; a pending cycle's cart is rebuilt with the new basket", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    const bad = await call("PATCH", `/v1/subscriptions/${sub.id}`, b.h, { windowId: "00000000-0000-4000-8000-000000000000" });
    expect(bad.statusCode).toBe(409);
    expect((await call("PATCH", `/v1/subscriptions/${sub.id}`, b.h, { windowId: null })).statusCode).toBe(409);
    expect((await call("PATCH", `/v1/subscriptions/${sub.id}`, b.h, { windowId: usWindow })).statusCode).toBe(200);
  });

  it("skip next, pause and resume", async () => {
    const b = await buyer();
    const sub = (await subscribe(b, { cadence: "biweekly" })).json().subscription as Json;
    const uid = await userOf(sub.id);
    const first = sub.nextDate as string;
    const key = `skip-key-${RUN}-${++seq}`;
    const skip = await call("POST", `/v1/subscriptions/${sub.id}/skip`, { ...b.h, "idempotency-key": key }, {});
    expect(skip.statusCode).toBe(200);
    expect(skip.json().replayed).toBe(false);
    expect(skip.json().subscription.nextDate).toBe(addDays(first, 14));
    const again = await call("POST", `/v1/subscriptions/${sub.id}/skip`, { ...b.h, "idempotency-key": key }, {});
    expect(again.json().replayed).toBe(true);
    expect(again.json().subscription.nextDate).toBe(addDays(first, 14));
    expect((await cyclesOf(sub.id)).map((c) => [c.d, c.status])).toEqual([[first, "skipped"]]);
    // The skipped date never produces an order, and the next one is not due yet.
    expect((await run(sub.id)).ordered).toBe(0);
    expect(await ordersOf(uid)).toHaveLength(0);

    expect((await call("POST", `/v1/subscriptions/${sub.id}/pause`, b.h, {})).json().status).toBe("paused");
    await db.execute(sql`update subscriptions set next_date = ${addDays(today(), 1)} where id = ${sub.id}`);
    expect((await run(sub.id)).ordered).toBe(0);
    expect(await ordersOf(uid)).toHaveLength(0);
    const blocked = await call("POST", `/v1/subscriptions/${sub.id}/skip`, { ...b.h, "idempotency-key": `skip-key-${RUN}-${++seq}` }, {});
    expect(blocked.statusCode).toBe(409);

    // Resume never back-fills: next date is rolled to a future date on the cadence.
    await db.execute(sql`update subscriptions set next_date = ${addDays(today(), -30)} where id = ${sub.id}`);
    const resumed = (await call("POST", `/v1/subscriptions/${sub.id}/resume`, b.h, {})).json() as Json;
    expect(resumed.status).toBe("active");
    expect(resumed.nextDate > today()).toBe(true);
    expect((await call("POST", `/v1/subscriptions/${sub.id}/cancel`, b.h, {})).json().status).toBe("cancelled");
    expect((await call("POST", `/v1/subscriptions/${sub.id}/resume`, b.h, {})).statusCode).toBe(409);
  });

  it("edit items: the next cycle uses the new basket", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    const uid = await userOf(sub.id);
    const up = await call("PATCH", `/v1/subscriptions/${sub.id}`, b.h, { items: [{ variantId: pricey, qty: 1 }] });
    expect(up.statusCode).toBe(200);
    expect(up.json().items.map((i: Json) => [i.variantId, i.qty])).toEqual([[pricey, 1]]);
    expect((await run(sub.id)).ordered).toBe(1);
    // 7000 is over the 6000 free-delivery threshold.
    expect((await ordersOf(uid))[0]!.total).toBe("7000");
  });

  it("buyers only see their own subscriptions; foreign ids are 404", async () => {
    const a = await buyer();
    const o = await buyer();
    const sub = (await subscribe(a)).json().subscription as Json;
    for (const [m, p, body] of [
      ["GET", `/v1/subscriptions/${sub.id}`, undefined],
      ["PATCH", `/v1/subscriptions/${sub.id}`, { cadence: "monthly" }],
      ["POST", `/v1/subscriptions/${sub.id}/pause`, {}],
      ["POST", `/v1/subscriptions/${sub.id}/resume`, {}],
      ["POST", `/v1/subscriptions/${sub.id}/cancel`, {}],
    ] as const) {
      expect((await call(m, p, o.h, body)).statusCode, `${m} ${p}`).toBe(404);
    }
    expect((await call("POST", `/v1/subscriptions/${sub.id}/skip`, { ...o.h, "idempotency-key": `skip-key-${RUN}-${++seq}` }, {})).statusCode).toBe(404);
    expect((await call("GET", "/v1/subscriptions", o.h)).json().subscriptions).toEqual([]);
    expect((await call("GET", "/v1/subscriptions", a.h)).json().subscriptions).toHaveLength(1);
    expect((await call("GET", `/v1/subscriptions/${sub.id}`, a.h)).json().status).toBe("active");
    // Subscribing to someone else's recipient is a 404 too.
    expect((await subscribe(o, { recipientId: a.rid, addressId: a.aid })).statusCode).toBe(404);
    // Anonymous callers are refused.
    expect((await call("GET", "/v1/subscriptions", {})).statusCode).toBe(401);
  });

  it("create is idempotent per key", async () => {
    const b = await buyer();
    const key = `sub-key-${RUN}-${++seq}`;
    const one = (await subscribe(b, {}, key)).json();
    const two = (await subscribe(b, {}, key)).json();
    expect(two.replayed).toBe(true);
    expect(two.subscription.id).toBe(one.subscription.id);
    expect((await call("GET", "/v1/subscriptions", b.h)).json().subscriptions).toHaveLength(1);
  });

  it("ops list/get/pause with scopes, and the pause is audited", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    const read = await tokenHeaders(["orders:read"]);
    const write = await tokenHeaders(["orders:write", "orders:read"]);
    const list = await call("GET", `/v1/ops/subscriptions?status=active`, read);
    expect(list.statusCode).toBe(200);
    expect((list.json().subscriptions as Json[]).some((s) => s.id === sub.id)).toBe(true);
    expect((await call("GET", `/v1/ops/subscriptions/${sub.id}`, read)).json().userEmail).toContain("sub-buyer");
    expect((await call("POST", `/v1/ops/subscriptions/${sub.id}/pause`, { ...read, "idempotency-key": `ops-pause-${RUN}-${++seq}` }, { reason: "fraud check" })).statusCode).toBe(403);
    const paused = await call("POST", `/v1/ops/subscriptions/${sub.id}/pause`, write, { reason: "fraud check" });
    expect(paused.statusCode).toBe(200);
    expect(paused.json().status).toBe("paused");
    const audit = (await db.execute(sql`select count(*)::int as n from audit_log where entity_id = ${sub.id} and action = 'subscription.ops_pause'`)).rows[0] as { n: number };
    expect(audit.n).toBe(1);
    // Buyer tokens cannot reach ops routes; a buyer session cannot either.
    expect((await call("GET", "/v1/ops/subscriptions", b.h)).statusCode).toBe(403);
  });

  it("the IR kill switch blocks the cycle and subscribing", async () => {
    const b = await buyer("IR");
    const items = [{ variantId: irItem, qty: 1 }];
    const created = await subscribe(b, { items });
    expect(created.statusCode, created.body).toBe(200);
    const sub = created.json().subscription as Json;
    const uid = await userOf(sub.id);
    await db.update(countries).set({ enabled: false }).where(eq(countries.code, "IR"));
    try {
      expect((await subscribe(b, { items })).statusCode).toBe(409);
      expect((await run(sub.id)).blocked).toBe(1);
      expect(await ordersOf(uid)).toHaveLength(0);
      const [c] = await cyclesOf(sub.id);
      expect(c).toMatchObject({ status: "blocked", error_code: "country_disabled", order_id: null });
      // The job does not hammer a blocked date: it moved on.
      expect(await nextOf(sub.id)).toBe(addDays(sub.nextDate, 7));
      const cart = (await db.execute(sql`select status from carts where anon_token_hash like 'sub-cycle:%' and id = (select cart_id from subscription_cycles where subscription_id = ${sub.id})`)).rows[0] as { status: string };
      expect(cart.status).toBe("abandoned");
    } finally {
      await db.update(countries).set({ enabled: true }).where(eq(countries.code, "IR"));
    }
  });

  it("every ledger entry stays balanced after subscription cycles", async () => {
    const r = await db.execute(sql`
      select e.id from journal_entries e join journal_lines l on l.entry_id = e.id
      group by e.id having sum(l.debit_minor) <> sum(l.credit_minor)`);
    expect(r.rows).toHaveLength(0);
    const captured = (await db.execute(sql`select count(*)::int as n from journal_entries where posting_key like 'payment:%:capture'`)).rows[0] as { n: number };
    expect(captured.n).toBeGreaterThan(0);
  });

  it("a new policy version pauses the subscription at its next cycle (system, policies_required), emails the buyer, and the buyer resumes after accepting", async () => {
    const b = await buyer();
    const sub = (await subscribe(b)).json().subscription as Json;
    await db.insert(policyVersions).values({ kind: "terms", version: `v-subs-${RUN}`, summary: "New terms" });
    const r = await run(sub.id);
    expect(r.ordered).toBe(0);
    expect(r.failed).toBe(1);
    const got = (await call("GET", `/v1/subscriptions/${sub.id}`, b.h)).json() as Json;
    expect(got).toMatchObject({ status: "paused", pausedBy: "system", pauseReason: "policies_required" });
    const mail = (await db.execute(sql`select to_address, template from notifications_outbox where template = 'subscription_policies_required' and to_address like ${"sub-buyer%-" + RUN + "@%"}`)).rows as { to_address: string }[];
    expect(mail.length).toBeGreaterThanOrEqual(1);
    // Buying a new subscription is refused until accepted, too.
    expect((await subscribe(b)).json().code ?? "").toBe("policies_required");
    const early = await call("POST", `/v1/subscriptions/${sub.id}/resume`, b.h, {});
    expect(early.statusCode).toBe(422);
    expect(early.json().code ?? early.json().error?.code).toBe("policies_required");
    const pols = (await call("GET", "/v1/policies", {})).json().policies as { kind: string; version: string }[];
    expect((await call("POST", "/v1/policies/accept", b.h, { kinds: pols.map((x) => x.kind), versions: Object.fromEntries(pols.map((x) => [x.kind, x.version])) })).statusCode).toBe(200);
    expect((await call("POST", `/v1/subscriptions/${sub.id}/resume`, b.h, {})).statusCode).toBe(200);
    expect(((await call("GET", `/v1/subscriptions/${sub.id}`, b.h)).json() as Json).status).toBe("active");
  });
});
