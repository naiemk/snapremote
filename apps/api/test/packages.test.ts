import { delegateCreator } from "./delegate.js";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, countries, createDb, deliveryWindows, media, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations,
} from "@snapremote/db";
import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { seedBootstrapAdmin } from "../src/seed.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping packages tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}

const BASE = "http://localhost:3000";
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secretB32: string): string {
  let bits = "";
  for (const ch of secretB32.replace(/=+$/, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("packages: plans, weekly contents, pricing, checkout and ledger", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let staffCookie: Record<string, string>;
  let usWindow: string;
  let mediaId: string;
  let a: string; // 1500
  let b: string; // 1000
  let c: string; // 2500
  let seq = 0;

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((x) => `${x.name}=${x.value}`).join("; ");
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
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, createdBy: await delegateCreator(db) });
    return { authorization: `Bearer ${t.token}` };
  }
  const day = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const balance = async (code: string) =>
    Number(((await db.execute(sql`select coalesce(sum(l.credit_minor - l.debit_minor),0)::text as b from journal_lines l join ledger_accounts a on a.id = l.account_id where a.code = ${code}`)).rows[0] as Json).b);

  async function addProduct(slug: string, amountMinor: number) {
    const [p] = await db.insert(products).values({ slug, status: "published", unit: "each" }).returning();
    await db.insert(productTranslations).values({ productId: p!.id, locale: "en", name: slug, approved: true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode: "US", available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `SKU-${slug}`, name: slug, active: true }).returning();
    const [pl] = await db.insert(priceLists).values({ name: `pl-${slug}`, currency: "EUR", countryCode: "US", version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: BigInt(amountMinor), currency: "EUR" });
    return v!.id;
  }

  /** Creates a plan with a version covering the delivery date; returns ids. */
  async function mkPlan(slug: string, priceMinor: number, items: { variantId: string; qty: number; kind?: string }[], opts: { publishVersion?: boolean; tier?: string } = {}) {
    const plan = await call("POST", "/v1/admin/packages", opsAdmin, {
      slug, name: { en: `Plan ${slug}`, sv: `Paket ${slug}` }, size: "couple", tier: opts.tier ?? "standard", cadence: "weekly",
      prices: [{ countryCode: "US", currency: "EUR", priceMinor }],
    });
    expect(plan.statusCode, JSON.stringify(plan.json())).toBe(200);
    const planId = plan.json().id as string;
    const v = await call("POST", `/v1/admin/packages/${planId}/versions`, opsAdmin, { weekStart: day(8), notes: { en: "New: tomatoes" }, items });
    expect(v.statusCode).toBe(200);
    const versionId = v.json().id as string;
    if (opts.publishVersion !== false) {
      const pv = await call("POST", `/v1/admin/package-versions/${versionId}/publish`, opsAdmin, {});
      expect(pv.statusCode).toBe(200);
    }
    return { planId, versionId };
  }

  async function buyerWithDelivery() {
    const { cookie } = await signIn(`pbuyer${++seq}@example.com`);
    const h = { cookie };
    const rid = (await call("POST", "/v1/recipients", h, { name: "Anna Lind", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const ad = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    const added = await call("POST", "/v1/cart/deliveries", h, { recipientId: rid, addressId: ad.json().id, deliveryDate: day(10), windowId: usWindow });
    expect(added.statusCode).toBe(200);
    return { h, cartDeliveryId: added.json().deliveries[0].id as string };
  }

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    const rails = new Rails([new FakeRail({ webhookSecret: "fake-secret" })], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    await seedBootstrapAdmin(db, "ops@example.com", "correct-horse-battery"); // first, so test keys can be delegated by this staff admin
    opsAdmin = await tokenHeaders(["areas:read", "areas:write", "countries:read", "countries:write", "catalog:read", "catalog:write", "audit:read"]);
    const ar = await call("POST", "/v1/admin/service-areas", opsAdmin, { countryCode: "US", slug: "us-all", name: { en: "us" }, timezone: "UTC" });
    const usArea = ar.json().id as string;
    await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-days`, opsAdmin, { days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, cutoffTime: "23:59", leadDays: 0, active: true })) });
    await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    a = await addProduct("flour", 1500);
    b = await addProduct("rice", 1000);
    c = await addProduct("roses", 2500);
    const [m] = await db.insert(media).values({ path: "pod/test.jpg", mime: "image/jpeg" } as never).returning();
    mediaId = m!.id;
    const first = await call("POST", "/v1/auth/sign-in/email", {}, { email: "ops@example.com", password: "correct-horse-battery" });
    const c1 = cookiesOf(first);
    const enable = await call("POST", "/v1/auth/two-factor/enable", { cookie: c1 }, { password: "correct-horse-battery" });
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    expect((await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: c1 }, { code: totp(secret) })).statusCode).toBe(200);
    const second = await call("POST", "/v1/auth/sign-in/email", {}, { email: "ops@example.com", password: "correct-horse-battery" });
    const done = await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: cookiesOf(second) }, { code: totp(secret) });
    expect(done.statusCode).toBe(200);
    staffCookie = { cookie: cookiesOf(done) };
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  it("publish validation: a price above the contents' retail value is rejected, and the planner reports margin", async () => {
    const plan = await call("POST", "/v1/admin/packages", opsAdmin, { slug: "too-dear", name: { en: "Too dear" }, size: "single", tier: "basic", cadence: "weekly", prices: [{ countryCode: "US", currency: "EUR", priceMinor: 9000 }] });
    const pid = plan.json().id as string;
    const v = await call("POST", `/v1/admin/packages/${pid}/versions`, opsAdmin, { weekStart: day(8), items: [{ variantId: a, qty: 1, unitCostIrr: 30_000_000 }] });
    const vid = v.json().id as string;
    const pub = await call("POST", `/v1/admin/package-versions/${vid}/publish`, opsAdmin, {});
    expect(pub.statusCode).toBe(409);
    expect(pub.json().code).toBe("package_price_invalid");
    // fix the price: publishes
    expect((await call("PATCH", `/v1/admin/packages/${pid}`, opsAdmin, { prices: [{ countryCode: "US", currency: "EUR", priceMinor: 1200 }] })).statusCode).toBe(200);
    expect((await call("POST", `/v1/admin/package-versions/${vid}/publish`, opsAdmin, {})).statusCode).toBe(200);
    expect((await call("POST", `/v1/admin/packages/${pid}/publish`, opsAdmin, {})).statusCode).toBe(200);
    // a published week cannot be edited, and a price above retail cannot be set afterwards
    expect((await call("PUT", `/v1/admin/package-versions/${vid}`, opsAdmin, { items: [{ variantId: a, qty: 1 }] })).statusCode).toBe(409);
    expect((await call("PATCH", `/v1/admin/packages/${pid}`, opsAdmin, { prices: [{ countryCode: "US", currency: "EUR", priceMinor: 1600 }] })).statusCode).toBe(409);
    // margin: no FX configured -> nulls; with FX -> numbers
    const m0 = (await call("GET", `/v1/admin/package-versions/${vid}/margin?country=US`, opsAdmin)).json();
    expect(m0).toMatchObject({ costIrr: 30_000_000, fxIrrPerMajor: null, marginBps: null, retailMinor: 1500 });
    await db.execute(sql`insert into settings (key, value) values ('fx_irr_per_major', '{"EUR": 60000000}'::jsonb) on conflict (key) do update set value = excluded.value`);
    const m1 = (await call("GET", `/v1/admin/package-versions/${vid}/margin?country=US`, opsAdmin)).json();
    expect(m1).toMatchObject({ costMinor: 50, marginMinor: 1150, belowFloor: false });
    // plan publish needs a price
    const bare = await call("POST", "/v1/admin/packages", opsAdmin, { slug: "bare", name: { en: "Bare" }, size: "single", tier: "basic", cadence: "weekly", prices: [] });
    expect((await call("POST", `/v1/admin/packages/${bare.json().id}/publish`, opsAdmin, {})).json().code).toBe("package_no_prices");
  });

  it("staff writes are audited and need the catalog scope", async () => {
    const { planId } = await mkPlan("audited", 3200, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]);
    const rows = await db.execute(sql`select action from audit_log where entity_id = ${planId} or action like 'package_version.%'`);
    const actions = rows.rows.map((r) => (r as Json).action);
    expect(actions).toEqual(expect.arrayContaining(["package.create", "package_version.create", "package_version.publish"]));
    const reader = await tokenHeaders(["catalog:read"]);
    expect((await call("POST", `/v1/admin/packages/${planId}/publish`, reader, {})).statusCode).toBe(403);
    expect((await call("GET", "/v1/admin/packages", reader)).statusCode).toBe(200);
  });

  it("buyers browse only published plans with a published week, in their locale", async () => {
    const { planId } = await mkPlan("browse-me", 3200, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]);
    const before = (await call("GET", "/v1/packages?country=US&locale=en", {})).json().packages.map((p: Json) => p.slug);
    expect(before).not.toContain("browse-me"); // plan still a draft
    expect((await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {})).statusCode).toBe(200);
    const sv = (await call("GET", "/v1/packages/browse-me?country=US&locale=sv&date=" + day(10), {})).json();
    expect(sv).toMatchObject({ name: "Paket browse-me", price: { amountMinor: 3200, currency: "EUR" } });
    expect(sv.contents).toMatchObject({ retailMinor: 4000, savingMinor: 800, whatChanges: "New: tomatoes" }); // sv falls back to en
    expect(sv.contents.items).toHaveLength(2);
    expect((await call("GET", "/v1/packages/browse-me?country=SE&locale=en", {})).statusCode).toBe(404);
  });

  it("add_cart_package with no address checks availability against the cart country", async () => {
    const { planId } = await mkPlan("us-only-pkg", 3200, [{ variantId: a, qty: 2 }], { publishVersion: false });
    await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {});
    const { cookie } = await signIn(`pbuyer${++seq}@example.com`);
    const h = { cookie };
    await db.update(countries).set({ enabled: true }).where(eq(countries.code, "SE"));
    const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "SE" });
    expect(added.json(), JSON.stringify(added.json())).toMatchObject({ countryCode: "SE" });
    const r = await call("PUT", `/v1/cart/deliveries/${added.json().deliveries[0].id}/package`, h, { packagePlanId: planId });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("package_unavailable");
  });

  it("set_cart_country keeps a delivery that holds only a package (strict: 409, lenient: unchanged)", async () => {
    const { planId } = await mkPlan("pkg-only-rebase", 3200, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }], { tier: "premium" });
    await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {});
    const { h, cartDeliveryId: cd } = await buyerWithDelivery();
    const addp = await call("PUT", `/v1/cart/deliveries/${cd}/package`, h, { packagePlanId: planId });
    expect(addp.statusCode, JSON.stringify(addp.json())).toBe(200);
    // Only the package remains: no items, no address
    await db.execute(sql`update cart_deliveries set address_id = null, recipient_id = null where id = ${cd}`);
    const strict = await call("PUT", "/v1/cart/country", h, { countryCode: "SE" });
    expect(strict.statusCode).toBe(409);
    expect(strict.json().code).toBe("country_mismatch");
    const cart = await call("GET", "/v1/cart", h);
    expect(cart.json().countryCode).toBe("US");
    expect(cart.json().deliveries).toHaveLength(1);
    expect(cart.json().deliveries[0].package).not.toBeNull();
    // Lenient path (add_delivery with a country) must not delete the package-only delivery either
    const lenient = await call("POST", "/v1/cart/deliveries", h, { countryCode: "SE" });
    expect(lenient.statusCode).toBe(200);
    expect(lenient.json().countryCode).toBe("US");
    expect(lenient.json().deliveries.some((x: { id: string }) => x.id === cd)).toBe(true);
  });

  it("a package order: price, discount, free delivery, add-on, checkout, payment, delivery and a balanced ledger", async () => {
    const { planId, versionId } = await mkPlan("weekly-couple", 3200, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]); // retail 4000
    await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {});
    const bal4000 = await balance("4000");
    const bal4010 = await balance("4010");
    const { h, cartDeliveryId } = await buyerWithDelivery();
    const add = await call("PUT", `/v1/cart/deliveries/${cartDeliveryId}/package`, h, { packagePlanId: planId });
    expect(add.statusCode).toBe(200);
    expect(add.json().deliveries[0].package).toMatchObject({ slug: "weekly-couple", priceMinor: 3200, retailMinor: 4000 });
    expect(add.json().subtotalMinor).toBe(3200);
    expect((await call("POST", `/v1/cart/deliveries/${cartDeliveryId}/items`, h, { variantId: c, qty: 1 })).statusCode).toBe(200);

    const q = (await call("POST", "/v1/checkout/quote", h, {})).json() as Json;
    // retail 4000 + 2500 add-on = 6500; package discount 800; the add-on alone (2500 < 6000) pays the 900 fee; total 6600
    expect(q).toMatchObject({ subtotalMinor: 6500, discountMinor: 800, deliveryFeeMinor: 900, totalMinor: 6600 });
    expect(q.deliveries[0]).toMatchObject({ packageVersionId: versionId, packageDiscountMinor: 800, freeDelivery: false, deliveryFeeMinor: 900 });
    expect(q.deliveries[0].lines.filter((l: Json) => l.packageVersionId === versionId)).toHaveLength(2);

    const o = await call("POST", "/v1/orders", h, { quoteId: q.quoteId, idempotencyKey: `pkg-idem-${++seq}-${Date.now()}` });
    expect(o.statusCode).toBe(200);
    const order = o.json().order as Json;
    expect(order).toMatchObject({ totalMinor: 6600, discountMinor: 800, state: "awaiting_payment" });
    expect(o.json().payment.amountMinor).toBe(6600);
    const items = await db.execute(sql`select count(*)::int as n, count(package_version_id)::int as pk, sum(line_total_minor)::int as s from order_items where order_id = ${order.id}`);
    expect(items.rows[0]).toMatchObject({ n: 3, pk: 2, s: 6500 });

    expect((await call("POST", `/v1/orders/${order.id}/capture`, h, {})).json().order.state).toBe("paid");
    const did = ((await call("GET", `/v1/orders/${order.id}`, h)).json() as Json).deliveries[0].id as string;
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, staffCookie)).statusCode).toBe(200);
    for (const to of ["placed_with_vendor", "out_for_delivery"]) expect((await call("POST", `/v1/fulfillment/deliveries/${did}/advance`, staffCookie, { to })).statusCode).toBe(200);
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/pod`, staffCookie, { photoMediaId: mediaId, recipientName: "A" })).statusCode).toBe(200);
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/advance`, staffCookie, { to: "delivered" })).statusCode).toBe(200);

    // product revenue is what the buyer paid for products (retail less the package discount); the fee is delivery revenue
    expect((await balance("4000")) - bal4000).toBe(5700);
    expect((await balance("4010")) - bal4010).toBe(900);
    const t = await tokenHeaders(["ledger:read"]);
    for (const x of (await call("GET", "/v1/ledger/trial-balance", t)).json().totals) expect(x.balanced).toBe(true);
  });

  it("package availability is re-checked at checkout and the cart can drop the package", async () => {
    const { planId, versionId } = await mkPlan("gone-soon", 3200, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]);
    await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {});
    const { h, cartDeliveryId } = await buyerWithDelivery();
    expect((await call("PUT", `/v1/cart/deliveries/${cartDeliveryId}/package`, h, { packagePlanId: planId })).statusCode).toBe(200);
    expect((await call("POST", `/v1/admin/package-versions/${versionId}/unpublish`, opsAdmin, {})).statusCode).toBe(200);
    const q = await call("POST", "/v1/checkout/quote", h, {});
    expect(q.statusCode).toBe(409);
    expect(q.json().code).toBe("package_unavailable");
    const rm = await call("DELETE", `/v1/cart/deliveries/${cartDeliveryId}/package`, h);
    expect(rm.json().deliveries[0].package).toBeNull();
    // an unpublished plan cannot be added at all
    const draft = await mkPlan("draft-only", 3200, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]);
    expect((await call("PUT", `/v1/cart/deliveries/${cartDeliveryId}/package`, h, { packagePlanId: draft.planId })).statusCode).toBe(404);
  });

  /** A buyer with a package delivery and a normal delivery (a x 2... see callers); returns the order and its two delivery ids. */
  async function mixedOrder(planId: string) {
    const { h, cartDeliveryId } = await buyerWithDelivery();
    const cart = (await call("GET", "/v1/cart", h)).json() as Json;
    const base = cart.deliveries[0];
    const second = await call("POST", "/v1/cart/deliveries", h, { recipientId: base.recipientId, addressId: base.addressId, deliveryDate: day(11), windowId: usWindow });
    expect(second.statusCode).toBe(200);
    const plainId = (second.json().deliveries as Json[]).find((x) => x.id !== cartDeliveryId)!.id as string;
    expect((await call("PUT", `/v1/cart/deliveries/${cartDeliveryId}/package`, h, { packagePlanId: planId })).statusCode).toBe(200);
    expect((await call("POST", `/v1/cart/deliveries/${plainId}/items`, h, { variantId: c, qty: 1 })).statusCode).toBe(200);
    const q = (await call("POST", "/v1/checkout/quote", h, {})).json() as Json;
    const o = await call("POST", "/v1/orders", h, { quoteId: q.quoteId, idempotencyKey: `mix-${++seq}-${Date.now()}` });
    expect(o.statusCode).toBe(200);
    const order = o.json().order as Json;
    expect((await call("POST", `/v1/orders/${order.id}/capture`, h, {})).json().order.state).toBe("paid");
    const rows = (await db.execute(sql`select id, discount_minor::int as disc, delivery_fee_minor::int as fee from deliveries where order_id = ${order.id} order by ref`)).rows as Json[];
    return { h, q, order, pkgDid: rows[0].id as string, plainDid: rows[1].id as string, rows };
  }
  const cancelDelivery = async (did: string) => {
    await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, staffCookie);
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/advance`, staffCookie, { to: "cancelled" })).statusCode).toBe(200);
  };
  const refunded = async (did: string) => Number(((await db.execute(sql`select coalesce(sum(amount_minor),0)::text as s from refunds where delivery_id = ${did} and state <> 'failed'`)).rows[0] as Json).s);

  it("a package discount stays with its delivery: cancel, refund and revenue in a mixed order", async () => {
    const { planId } = await mkPlan("mixed-pkg", 2400, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]); // retail 4000, discount 1600
    await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {});
    const set = await call("PUT", "/v1/admin/delivery-pricing/US", opsAdmin, { feeMinor: 1000, freeAboveMinor: null });
    expect(set.statusCode).toBe(200);
    try {
      // order 1: cancel the package delivery, then the normal one
      const m = await mixedOrder(planId);
      expect(m.q).toMatchObject({ subtotalMinor: 6500, discountMinor: 1600, deliveryFeeMinor: 1000, totalMinor: 5900 });
      expect(m.rows[0]).toMatchObject({ disc: 1600, fee: 0 });
      expect(m.rows[1]).toMatchObject({ disc: 0, fee: 1000 });
      await cancelDelivery(m.pkgDid);
      expect(await refunded(m.pkgDid)).toBe(2400); // exactly what was paid for it, not a pro-rata share of the discount
      await cancelDelivery(m.plainDid);
      expect(await refunded(m.plainDid)).toBe(3500); // 2500 + 1000 fee
      // order 2: revenue per delivery
      const b4000 = await balance("4000");
      const b4010 = await balance("4010");
      const m2 = await mixedOrder(planId);
      for (const did of [m2.plainDid, m2.pkgDid]) {
        await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, staffCookie);
        for (const to of ["placed_with_vendor", "out_for_delivery"]) expect((await call("POST", `/v1/fulfillment/deliveries/${did}/advance`, staffCookie, { to })).statusCode).toBe(200);
        expect((await call("POST", `/v1/fulfillment/deliveries/${did}/pod`, staffCookie, { photoMediaId: mediaId, recipientName: "A" })).statusCode).toBe(200);
        expect((await call("POST", `/v1/fulfillment/deliveries/${did}/advance`, staffCookie, { to: "delivered" })).statusCode).toBe(200);
        if (did === m2.plainDid) {
          expect((await balance("4000")) - b4000).toBe(2500);
          expect((await balance("4010")) - b4010).toBe(1000);
        }
      }
      expect((await balance("4000")) - b4000).toBe(2500 + 2400);
      expect((await balance("4010")) - b4010).toBe(1000);
    } finally {
      await call("PUT", "/v1/admin/delivery-pricing/US", opsAdmin, { feeMinor: 900, freeAboveMinor: 6000 });
    }
  });

  it("a package-only delivery has no fee, and its free-delivery threshold ignores package lines", async () => {
    const { planId } = await mkPlan("fee-pkg", 3200, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]); // retail 4000
    await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {});
    const { h, cartDeliveryId } = await buyerWithDelivery();
    expect((await call("PUT", `/v1/cart/deliveries/${cartDeliveryId}/package`, h, { packagePlanId: planId })).statusCode).toBe(200);
    const only = (await call("POST", "/v1/checkout/quote", h, {})).json() as Json;
    expect(only.deliveries[0]).toMatchObject({ deliveryFeeMinor: 0, freeDelivery: true });
    // 4000 of package lines + 2500 add-on is above the 6000 threshold, but the add-on alone is not
    await call("POST", `/v1/cart/deliveries/${cartDeliveryId}/items`, h, { variantId: c, qty: 1 });
    const mixed = (await call("POST", "/v1/checkout/quote", h, {})).json() as Json;
    expect(mixed.deliveries[0]).toMatchObject({ deliveryFeeMinor: 900, freeDelivery: false, amountToFreeDeliveryMinor: 3500 });
  });

  it("a substitution refund on a package line is scaled by package price over retail", async () => {
    const cheap = await addProduct("cheap-oats", 1000);
    const { planId } = await mkPlan("sub-pkg", 2400, [{ variantId: a, qty: 2 }, { variantId: b, qty: 1 }]); // retail 4000, paid 60%
    await call("POST", `/v1/admin/packages/${planId}/publish`, opsAdmin, {});
    const { h, cartDeliveryId } = await buyerWithDelivery();
    expect((await call("PUT", `/v1/cart/deliveries/${cartDeliveryId}/package`, h, { packagePlanId: planId })).statusCode).toBe(200);
    const q = (await call("POST", "/v1/checkout/quote", h, {})).json() as Json;
    const o = await call("POST", "/v1/orders", h, { quoteId: q.quoteId, idempotencyKey: `sub-${++seq}-${Date.now()}` });
    const order = o.json().order as Json;
    expect((await call("POST", `/v1/orders/${order.id}/capture`, h, {})).json().order.state).toBe("paid");
    const item = (await db.execute(sql`select id from order_items where order_id = ${order.id} and variant_id = ${a}`)).rows[0] as Json;
    const r = await call("POST", `/v1/fulfillment/order-items/${item.id}/substitution`, staffCookie, { substituteVariantId: cheap, rule: "best_match" });
    expect(r.statusCode).toBe(200);
    // retail gap (1500 - 1000) x 2 = 1000, scaled by 2400 / 4000
    const sum = await db.execute(sql`select coalesce(sum(amount_minor),0)::int as s from refunds where order_id = ${order.id} and state <> 'failed'`);
    expect(sum.rows[0]).toMatchObject({ s: 600 });
  });
});
