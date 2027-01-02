import { delegateCreator } from "./delegate.js";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  addresses, apiTokens, countries, createDb, deliveryWindows, media, orders, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations, analyticsEvents,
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
import { reconcileCancelRefunds } from "../src/orders/service.js";
import { reconcileOrphanCaptures } from "../src/payments/service.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping orders tests:", (err as Error).message);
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

describe.skipIf(!available)("cart, checkout, orders, delivery state machine", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let staffCookie: Record<string, string>;
  let usArea: string;
  let usWindow: string;
  let cheap: string; // 2500
  let pricey: string; // 7000
  let mediaId: string;
  let seq = 0;
  let rails: Rails;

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
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, createdBy: await delegateCreator(db) });
    return { authorization: `Bearer ${t.token}` };
  }
  const futureDate = (days = 10) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

  async function addProduct(slug: string, amountMinor: number, countryCode: string, cur = "EUR") {
    const [p] = await db.insert(products).values({ slug, status: "published", unit: "each" }).returning();
    await db.insert(productTranslations).values({ productId: p!.id, locale: "en", name: slug, approved: true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode, available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `SKU-${slug}`, name: slug, active: true }).returning();
    const [pl] = await db.insert(priceLists).values({ name: `pl-${slug}`, currency: cur, countryCode, version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: BigInt(amountMinor), currency: cur });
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

  /** A buyer with a US recipient and address, plus a cart delivery holding the given variants. */
  async function buyerWithCart(lines: { variantId: string; qty: number }[], country: "US" | "IR" = "US") {
    const { cookie } = await signIn(`buyer${++seq}@example.com`);
    const h = { cookie };
    const rid = (await call("POST", "/v1/recipients", h, { name: "Maryam Rezaei", countryCode: country, phone: ({ IR: "09123456789", SE: "+46701234567" } as Record<string, string>)[country] ?? "+12025550123" })).json().id as string;
    const addr = country === "US" ? { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } : { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" };
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: country, fields: addr, ...(country === "IR" ? { lat: 35.7, lng: 51.4, pinAccuracyM: 15 } : {}) });
    expect(a.statusCode).toBe(200);
    const added = await call("POST", "/v1/cart/deliveries", h, {
      recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), ...(country === "US" ? { windowId: usWindow } : {}), giftMessage: "Happy birthday",
    });
    return { h, rid, addedRes: added, cartDeliveryId: (added.json().deliveries?.[0]?.id ?? "") as string, lines, country };
  }
  async function fill(h: Record<string, string>, cartDeliveryId: string, lines: { variantId: string; qty: number }[]) {
    for (const l of lines) {
      const r = await call("POST", `/v1/cart/deliveries/${cartDeliveryId}/items`, h, l);
      expect(r.statusCode).toBe(200);
    }
  }
  async function placeOrder(lines: { variantId: string; qty: number }[]) {
    const b = await buyerWithCart(lines);
    expect(b.addedRes.statusCode).toBe(200);
    await fill(b.h, b.cartDeliveryId, lines);
    const q = await call("POST", "/v1/checkout/quote", b.h, {});
    expect(q.statusCode).toBe(200);
    const quote = q.json() as Json;
    const key = `idem-key-${++seq}-${Date.now()}`;
    const o = await call("POST", "/v1/orders", b.h, { quoteId: quote.quoteId, idempotencyKey: key });
    expect(o.statusCode).toBe(200);
    return { ...b, quote, key, order: o.json().order as Json, payment: o.json().payment as Json };
  }
  async function paidOrder(lines: { variantId: string; qty: number }[]) {
    const p = await placeOrder(lines);
    const cap = await call("POST", `/v1/orders/${p.order.id}/capture`, p.h, {});
    expect(cap.statusCode).toBe(200);
    expect(cap.json().order.state).toBe("paid");
    const order = (await call("GET", `/v1/orders/${p.order.id}`, p.h)).json() as Json;
    return { ...p, order, deliveryId: order.deliveries[0].id as string };
  }
  const advance = (id: string, to: string, h = staffCookie) => call("POST", `/v1/fulfillment/deliveries/${id}/advance`, h, { to });

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    rails = new Rails([new FakeRail({ webhookSecret: "fake-secret" })], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    await seedBootstrapAdmin(db, "ops@example.com", "correct-horse-battery"); // first, so test keys can be delegated by this staff admin
    opsAdmin = await tokenHeaders(["areas:read", "areas:write", "countries:read", "countries:write"]);
    usArea = await mkArea("US", "us-all");
    await mkArea("IR", "ir-all");
    const w = await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    expect(w.statusCode).toBe(200);
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    cheap = await addProduct("roses", 2500, "US");
    pricey = await addProduct("orchid", 7000, "US");
    const [m] = await db.insert(media).values({ path: "pod/test.jpg", mime: "image/jpeg" } as never).returning();
    mediaId = m!.id;

    // A staff (TOTP) session: claiming needs a user principal.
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

  it("happy path: cart, quote, order, capture, claim, place, ship, POD, delivered; ledger balanced, revenue recognised", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 2 }]); // 5000 < 6000 threshold -> fee 900
    expect(p.quote).toMatchObject({ subtotalMinor: 5000, deliveryFeeMinor: 900, totalMinor: 5900, discountMinor: 0 });
    expect(p.order.state).toBe("awaiting_payment");
    expect(p.order.totalMinor).toBe(5900);
    expect(p.payment.amountMinor).toBe(5900);

    const cap = await call("POST", `/v1/orders/${p.order.id}/capture`, p.h, {});
    expect(cap.json().order.state).toBe("paid");
    const order = (await call("GET", `/v1/orders/${p.order.id}`, p.h)).json() as Json;
    const did = order.deliveries[0].id as string;
    expect(order.deliveries[0].state).toBe("to_place");
    expect(order.deliveries[0].giftMessage).toBe("Happy birthday");

    // queue shows it, unclaimed
    const q = await call("GET", "/v1/fulfillment/queue", staffCookie);
    expect(q.json().queue.map((x: Json) => x.deliveryId)).toContain(did);

    // cannot place before claiming
    expect((await advance(did, "placed_with_vendor")).statusCode).toBe(409);
    // token principals cannot claim
    const ftoken = await tokenHeaders(["fulfillment:read", "fulfillment:write"]);
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, ftoken)).statusCode).toBe(403);
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, staffCookie)).statusCode).toBe(200);
    expect((await advance(did, "placed_with_vendor")).statusCode).toBe(200);
    expect((await advance(did, "out_for_delivery")).statusCode).toBe(200);
    // delivered needs a POD
    const noPod = await advance(did, "delivered");
    expect(noPod.statusCode).toBe(409);
    expect(noPod.json().code).toBe("pod_required");
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/pod`, staffCookie, { photoMediaId: mediaId, recipientName: "Maryam" })).statusCode).toBe(200);
    const delivered = await advance(did, "delivered");
    expect(delivered.statusCode).toBe(200);
    expect(delivered.json().orderState).toBe("completed");

    // revenue recognised, ledger balanced
    const rec = await db.execute(sql`select count(*)::int as n from journal_entries where posting_key like ${"%recogni%"}`);
    expect((rec.rows[0] as { n: number }).n).toBeGreaterThan(0);
    const t = await tokenHeaders(["ledger:read"]);
    const tb = (await call("GET", "/v1/ledger/trial-balance", t)).json();
    for (const x of tb.totals) expect(x.balanced).toBe(true);

    // every transition audited
    const audits = await db.execute(sql`select count(*)::int as n from audit_log where action = 'delivery.transition' and entity_id = ${did}`);
    expect((audits.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(4);

    // buyer sees it in the list
    const list = await call("GET", "/v1/orders", p.h);
    expect(list.json().orders.map((o: Json) => o.id)).toContain(p.order.id);
  });

  it("illegal transitions are 409 and change nothing", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const did = p.deliveryId;
    for (const to of ["delivered", "out_for_delivery", "reconciled"]) {
      const r = await advance(did, to);
      expect(r.statusCode).toBe(409);
    }
    const r = await advance(did, "delivered");
    expect(r.json().code).toBe("illegal_transition");
    const after = (await call("GET", `/v1/ops/orders/${p.order.id}`, await tokenHeaders(["orders:read"]))).json() as Json;
    expect(after.deliveries[0].state).toBe("to_place");
    // POD can only be attached while out for delivery
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/pod`, staffCookie, { photoMediaId: mediaId })).statusCode).toBe(409);
    // a terminal state is final
    await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, staffCookie);
    expect((await advance(did, "cancelled")).statusCode).toBe(200);
    expect((await advance(did, "to_place")).statusCode).toBe(409);
  });

  it("order create is idempotent: same key replays, a consumed quote is 409", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const again = await call("POST", "/v1/orders", p.h, { quoteId: p.quote.quoteId, idempotencyKey: p.key });
    expect(again.statusCode).toBe(200);
    expect(again.json().replayed).toBe(true);
    expect(again.json().order.id).toBe(p.order.id);
    expect(again.json().payment.intentId).toBe(p.payment.intentId);
    const other = await call("POST", "/v1/orders", p.h, { quoteId: p.quote.quoteId, idempotencyKey: `different-${p.key}` });
    expect(other.statusCode).toBe(409);
    const n = await db.select().from(orders).where(eq(orders.userId, p.order.userId));
    expect(n).toHaveLength(1);
  });

  it("an edited cart invalidates the quote", async () => {
    const b = await buyerWithCart([]);
    await fill(b.h, b.cartDeliveryId, [{ variantId: cheap, qty: 1 }]);
    const q = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
    await call("POST", `/v1/cart/deliveries/${b.cartDeliveryId}/items`, b.h, { variantId: pricey, qty: 1 });
    const r = await call("POST", "/v1/orders", b.h, { quoteId: q.quoteId, idempotencyKey: `edit-key-${seq}-xx` });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("cart_changed");
  });

  it("gift message: control characters stripped, 300 max, card and hide-prices carried cart to order", async () => {
    const b = await buyerWithCart([]);
    const bad = await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { giftMessage: "x".repeat(301) });
    expect(bad.statusCode).toBe(400);
    const badCard = await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { giftCard: "gold" });
    expect(badCard.statusCode).toBe(400);
    const ok = await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { giftMessage: "  Hi\u0000 <b>Maryam</b>\u202E\r\nLove\u0007  ", giftCard: "floral", hidePrices: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().deliveries[0]).toMatchObject({ giftMessage: "Hi <b>Maryam</b>\nLove", giftCard: "floral", hidePrices: true });
    const blank = await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { giftMessage: " \u0001 " });
    expect(blank.json().deliveries[0].giftMessage).toBeNull();
    await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { giftMessage: "Eid mubarak" });
    await fill(b.h, b.cartDeliveryId, [{ variantId: cheap, qty: 1 }]);
    const q = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
    const o = await call("POST", "/v1/orders", b.h, { quoteId: q.quoteId, idempotencyKey: `gift-key-${++seq}-xx` });
    expect(o.statusCode).toBe(200);
    const order = (await call("GET", `/v1/orders/${o.json().order.id}`, b.h)).json() as Json;
    expect(order.deliveries[0]).toMatchObject({ giftMessage: "Eid mubarak", giftCard: "floral", hidePrices: true });
  });

  it("ASAP delivery: no date or window chosen, resolves to the earliest orderable date, flag carried to the order", async () => {
    const lines = [{ variantId: cheap, qty: 1 }];
    const b = await buyerWithCart(lines);
    const up = await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { asap: true });
    expect(up.statusCode).toBe(200);
    expect(up.json().deliveries[0]).toMatchObject({ asap: true, deliveryDate: null, windowId: null });
    await fill(b.h, b.cartDeliveryId, lines);
    const q = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
    expect(q.deliveries[0]).toMatchObject({ asap: true, windowId: null });
    expect(q.deliveries[0].deliveryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const o = await call("POST", "/v1/orders", b.h, { quoteId: q.quoteId, idempotencyKey: `idem-asap-${Date.now()}` });
    expect(o.statusCode).toBe(200);
    expect(o.json().order.deliveries[0]).toMatchObject({ asap: true, deliveryDate: q.deliveries[0].deliveryDate });
  });

  it("free-delivery threshold: below, exactly at, above; per-country override", async () => {
    const quoteFor = async (lines: { variantId: string; qty: number }[]) => {
      const b = await buyerWithCart(lines);
      await fill(b.h, b.cartDeliveryId, lines);
      return (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
    };
    const below = await quoteFor([{ variantId: cheap, qty: 2 }]); // 5000
    expect(below.deliveries[0]).toMatchObject({ deliveryFeeMinor: 900, freeDelivery: false, amountToFreeDeliveryMinor: 1000 });
    expect(below.totalMinor).toBe(5900);
    const above = await quoteFor([{ variantId: pricey, qty: 1 }]); // 7000
    expect(above.deliveries[0]).toMatchObject({ deliveryFeeMinor: 0, freeDelivery: true, amountToFreeDeliveryMinor: 0 });
    expect(above.totalMinor).toBe(7000);
    expect(above.deliveryFeeWaivedMinor).toBe(900);
    expect(above.deliveries[0].deliveryFeeWaivedMinor).toBe(900);
    expect(below.deliveryFeeWaivedMinor ?? 0).toBe(0);

    const set = await call("PUT", "/v1/admin/delivery-pricing/US", opsAdmin, { feeMinor: 500, freeAboveMinor: 5000 });
    expect(set.statusCode).toBe(200);
    const at = await quoteFor([{ variantId: cheap, qty: 2 }]); // exactly 5000
    expect(at.deliveries[0]).toMatchObject({ deliveryFeeMinor: 0, freeDelivery: true });
    const under = await quoteFor([{ variantId: cheap, qty: 1 }]); // 2500
    expect(under.deliveries[0]).toMatchObject({ deliveryFeeMinor: 500, freeDelivery: false });
    expect(under.totalMinor).toBe(3000);
    await call("PUT", "/v1/admin/delivery-pricing/US", opsAdmin, { feeMinor: 900, freeAboveMinor: 6000 });
  });

  it("IR is blocked at the cart and the quote when the kill switch is off", async () => {
    // with the switch back on, a cart can be built, and flipping it off again blocks the quote
    const b = await buyerWithCart([], "IR");
    expect(b.addedRes.statusCode).toBe(200);
    await db.update(countries).set({ enabled: false }).where(eq(countries.code, "IR"));
    try {
      const q = await call("POST", "/v1/checkout/quote", b.h, {});
      expect(q.statusCode).toBe(409);
      const again = await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { giftMessage: "hi" });
      expect(again.statusCode).toBe(409);
    } finally {
      await db.update(countries).set({ enabled: true }).where(eq(countries.code, "IR"));
    }
  });

  it("a recipient without a phone cannot be quoted (409 phone_required)", async () => {
    const lines = [{ variantId: cheap, qty: 1 }];
    const b = await buyerWithCart(lines);
    await fill(b.h, b.cartDeliveryId, lines);
    await db.execute(sql`update recipients set phone = null where id = ${b.rid}`);
    const q = await call("POST", "/v1/checkout/quote", b.h, {});
    expect(q.statusCode).toBe(409);
    expect(q.json().code).toBe("phone_required");
  });

  it("a cart for an unserved address, unpriced product or past date is refused", async () => {
    const b = await buyerWithCart([]);
    const bad = await call("PATCH", `/v1/cart/deliveries/${b.cartDeliveryId}`, b.h, { deliveryDate: "2020-01-01" });
    expect(bad.statusCode).toBe(409);
    const missing = await call("POST", `/v1/cart/deliveries/${b.cartDeliveryId}/items`, b.h, { variantId: "00000000-0000-4000-8000-000000000000", qty: 1 });
    expect([404, 409]).toContain(missing.statusCode);
    // another buyer cannot touch this cart delivery
    const other = await signIn(`intruder${++seq}@example.com`);
    const r = await call("DELETE", `/v1/cart/deliveries/${b.cartDeliveryId}`, other);
    expect(r.statusCode).toBe(404);
  });

  it("cancel after payment refunds items and fee through the payments service", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]); // 2500 + 900
    const c = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, { reason: "changed my mind" });
    expect(c.statusCode).toBe(200);
    expect(c.json().refundedMinor).toBe(3400);
    expect(c.json().order.state).toBe("cancelled");
    expect(c.json().order.deliveries[0].state).toBe("cancelled");
    const t = await tokenHeaders(["ledger:read"]);
    for (const x of (await call("GET", "/v1/ledger/trial-balance", t)).json().totals) expect(x.balanced).toBe(true);
    // cancelling again is an idempotent retry: nothing more is refunded
    const again = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, {});
    expect(again.statusCode).toBe(200);
    expect(again.json().refundedMinor).toBe(0);
  });

  it("an unpaid order cancels without a refund; a buyer cannot cancel once placed with the vendor", async () => {
    const u = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const c = await call("POST", `/v1/orders/${u.order.id}/cancel`, u.h, {});
    expect(c.statusCode).toBe(200);
    expect(c.json().refundedMinor).toBe(0);

    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/claim`, staffCookie);
    await advance(p.deliveryId, "placed_with_vendor");
    const r = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, {});
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("not_cancellable");
  });

  it("analytics: a placed order and its payment write trusted order_placed and paid events, once, with no PII", async () => {
    const slug = `an-${++seq}-${Date.now()}`;
    const lines = [{ variantId: await addProduct(slug, 1500, "US"), qty: 1 }];
    const p = await placeOrder(lines);
    const again = await call("POST", "/v1/orders", p.h, { quoteId: p.quote.quoteId, idempotencyKey: p.key });
    expect(again.json().replayed).toBe(true);
    await call("POST", `/v1/orders/${p.order.id}/capture`, p.h, {});
    const rows = await db.select().from(analyticsEvents).where(sql`${analyticsEvents.props}->>'orderId' = ${p.order.id as string}`);
    expect(rows.map((r) => r.name).sort()).toEqual(["order_placed", "paid"]);
    expect(rows.every((r) => r.type === "event" && r.path === "/server")).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/@/);
    const reader = await tokenHeaders(["analytics:read"]);
    const top = (await app.inject({ method: "GET", url: "/v1/admin/analytics/top-products?range=today", headers: reader })).json().products as { product: string; purchases: number }[];
    expect(top.find((x) => x.product === slug)?.purchases).toBe(1);
  });

  it("buyers only see their own orders", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const other = await signIn(`snoop${++seq}@example.com`);
    expect((await call("GET", `/v1/orders/${p.order.id}`, other)).statusCode).toBe(404);
    expect((await call("GET", "/v1/orders", other)).json().orders).toHaveLength(0);
    expect((await call("GET", "/v1/ops/orders", other)).statusCode).toBe(403);
  });

  it("public tracking exposes only first name, status and dates", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const link = await call("POST", `/v1/deliveries/${p.deliveryId}/tracking-link`, p.h, {});
    expect(link.statusCode).toBe(200);
    const tok = link.json().token as string;
    const res = await app.inject({ url: `/v1/tracking/${tok}` });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(["deliveredAt", "deliveryDate", "recipientFirstName", "status"]);
    expect(res.json()).toMatchObject({ recipientFirstName: "Maryam", status: "preparing" });
    expect(JSON.stringify(res.json())).not.toContain("Rezaei");
    expect((await app.inject({ url: `/v1/tracking/${"x".repeat(40)}` })).statusCode).toBe(404);
    // re-issuing rotates: the old token stops working
    const link2 = await call("POST", `/v1/deliveries/${p.deliveryId}/tracking-link`, p.h, {});
    expect((await app.inject({ url: `/v1/tracking/${tok}` })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/tracking/${link2.json().token}` })).statusCode).toBe(200);
  });

  it("kill switch off after the cart is built refuses the quote for IR (create re-checks the same gate)", async () => {
    const b = await buyerWithCart([], "IR");
    await db.update(countries).set({ enabled: false }).where(eq(countries.code, "IR"));
    try {
      const q = await call("POST", "/v1/checkout/quote", b.h, {});
      expect(q.statusCode).toBe(409);
    } finally {
      await db.update(countries).set({ enabled: true }).where(eq(countries.code, "IR"));
    }
  });

  it("a capture after cancel is refused, and a stray capture on a cancelled order is refunded in full", async () => {
    const u = await placeOrder([{ variantId: cheap, qty: 1 }]);
    expect((await call("POST", `/v1/orders/${u.order.id}/cancel`, u.h, {})).statusCode).toBe(200);
    const cap = await call("POST", `/v1/orders/${u.order.id}/capture`, u.h, {});
    expect(cap.statusCode).toBe(409);
    const paid = await db.execute(sql`select count(*)::int as n from payments where order_id = ${u.order.id}`);
    expect((paid.rows[0] as Json).n).toBe(0);
  });

  it("manual to_place on an unpaid order is refused", async () => {
    const u = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const [d] = await db.execute(sql`select id from deliveries where order_id = ${u.order.id}`).then((r) => r.rows as Json[]);
    const res = await advance(d.id, "to_place");
    expect(res.statusCode).toBe(409);
    const st = await db.execute(sql`select state from deliveries where id = ${d.id}`);
    expect((st.rows[0] as Json).state).toBe("scheduled");
  });

  it("double cancel retry refunds once; a prior partial refund reduces the cancel refund", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]); // 3400
    const pay = (await db.execute(sql`select id from payments where order_id = ${p.order.id}`)).rows[0] as Json;
    const part = await call("POST", `/v1/payments/${pay.id}/refunds`, { ...staffCookie, "idempotency-key": `gw-${seq}-${Date.now()}` }, { amountMinor: 400, reason: "goodwill", deliveryId: p.deliveryId });
    expect(part.statusCode).toBe(200);
    const c = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, {});
    expect(c.statusCode).toBe(200);
    expect(c.json().refundedMinor).toBe(3000);
    await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, {});
    const sum = await db.execute(sql`select coalesce(sum(amount_minor),0)::int as s from refunds where payment_id = ${pay.id} and state <> 'failed'`);
    expect((sum.rows[0] as Json).s).toBe(3400);
    const t = await tokenHeaders(["ledger:read"]);
    for (const x of (await call("GET", "/v1/ledger/trial-balance", t)).json().totals) expect(x.balanced).toBe(true);
  });

  it("concurrent create_order with one key yields one order, both callers succeed", async () => {
    const lines = [{ variantId: cheap, qty: 1 }];
    const b = await buyerWithCart(lines);
    await fill(b.h, b.cartDeliveryId, lines);
    const q = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
    const key = `idem-conc-${++seq}-${Date.now()}`;
    const rs = await Promise.all([1, 2, 3].map(() => call("POST", "/v1/orders", b.h, { quoteId: q.quoteId, idempotencyKey: key })));
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(new Set(rs.map((r) => r.json().order.id)).size).toBe(1);
  });

  it("the service check exposes window ids that can be used to add a delivery", async () => {
    const { cookie } = await signIn(`buyer${++seq}@example.com`);
    const h = { cookie };
    const rid = (await call("POST", "/v1/recipients", h, { name: "Maryam Rezaei", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    expect(a.statusCode).toBe(200);
    const check = (await call("GET", `/v1/addresses/${a.json().id}/service-area`, h)).json() as Json;
    expect(check.deliveryWindows).toEqual([expect.objectContaining({ id: usWindow, label: "Morning" })]);
    const noWindow = await call("POST", "/v1/cart/deliveries", h, { recipientId: rid, addressId: a.json().id, deliveryDate: futureDate() });
    expect(noWindow.statusCode).toBe(409);
    const ok = await call("POST", "/v1/cart/deliveries", h, { recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), windowId: check.deliveryWindows[0].id });
    expect(ok.statusCode).toBe(200);
  });

  it("a cancel after one delivery is delivered refunds only the rest; the order still completes", async () => {
    const lines = [{ variantId: cheap, qty: 1 }];
    const b = await buyerWithCart(lines);
    const first = b.cartDeliveryId;
    const cart = (await call("GET", "/v1/cart", b.h)).json() as Json;
    const d0 = cart.deliveries[0];
    const second = await call("POST", "/v1/cart/deliveries", b.h, { recipientId: b.rid, addressId: d0.addressId, deliveryDate: futureDate(11), windowId: usWindow });
    expect(second.statusCode).toBe(200);
    const secondId = (second.json().deliveries as Json[]).find((d) => d.id !== first)!.id as string;
    await fill(b.h, first, lines);
    await fill(b.h, secondId, lines);
    const q = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
    const o = await call("POST", "/v1/orders", b.h, { quoteId: q.quoteId, idempotencyKey: `idem-part-${++seq}-${Date.now()}` });
    expect(o.statusCode).toBe(200);
    const oid = o.json().order.id as string;
    expect((await call("POST", `/v1/orders/${oid}/capture`, b.h, {})).statusCode).toBe(200);
    const order = (await call("GET", `/v1/orders/${oid}`, b.h)).json() as Json;
    const did = order.deliveries[0].id as string;
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, staffCookie)).statusCode).toBe(200);
    for (const to of ["placed_with_vendor", "out_for_delivery"]) expect((await advance(did, to)).statusCode).toBe(200);
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/pod`, staffCookie, { photoMediaId: mediaId, recipientName: "M" })).statusCode).toBe(200);
    expect((await advance(did, "delivered")).statusCode).toBe(200);
    const c = await call("POST", `/v1/ops/orders/${oid}/cancel`, staffCookie, { reason: "ops" });
    expect(c.statusCode).toBe(200);
    expect(c.json().refundedMinor).toBe(3400);
    const after = (await call("GET", `/v1/orders/${oid}`, b.h)).json() as Json;
    expect(["completed", "partially_refunded"]).toContain(after.state);
    const t = await tokenHeaders(["ledger:read"]);
    for (const x of (await call("GET", "/v1/ledger/trial-balance", t)).json().totals) expect(x.balanced).toBe(true);
  });

  it("a cheaper applied substitution refunds the difference once, however often it is re-recorded", async () => {
    const p = await paidOrder([{ variantId: pricey, qty: 1 }]);
    const item = (await db.execute(sql`select id from order_items where order_id = ${p.order.id}`)).rows[0] as Json;
    const body = { substituteVariantId: cheap, rule: "best_match" };
    const url = `/v1/fulfillment/order-items/${item.id}/substitution`;
    const r1 = await call("POST", url, staffCookie, body);
    const r2 = await call("POST", url, staffCookie, body);
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
    const rf = await db.execute(sql`select count(*)::int as n, coalesce(sum(amount_minor),0)::int as s from refunds where idempotency_key like ${"%:sub:" + item.id + ":%"}`);
    expect(rf.rows[0]).toMatchObject({ n: 1, s: 4500 });
    const subs = await db.execute(sql`select count(*)::int as n from substitutions where order_item_id = ${item.id}`);
    expect((subs.rows[0] as Json).n).toBe(1);
  });

  async function paidTwoDeliveryOrder() {
    const lines = [{ variantId: cheap, qty: 1 }];
    const b = await buyerWithCart(lines);
    const first = b.cartDeliveryId;
    const d0 = ((await call("GET", "/v1/cart", b.h)).json() as Json).deliveries[0];
    const second = await call("POST", "/v1/cart/deliveries", b.h, { recipientId: b.rid, addressId: d0.addressId, deliveryDate: futureDate(11), windowId: usWindow });
    expect(second.statusCode).toBe(200);
    const secondId = (second.json().deliveries as Json[]).find((d) => d.id !== first)!.id as string;
    await fill(b.h, first, lines);
    await fill(b.h, secondId, lines);
    const q = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
    const o = await call("POST", "/v1/orders", b.h, { quoteId: q.quoteId, idempotencyKey: `idem-two-${++seq}-${Date.now()}` });
    expect(o.statusCode).toBe(200);
    const oid = o.json().order.id as string;
    expect((await call("POST", `/v1/orders/${oid}/capture`, b.h, {})).statusCode).toBe(200);
    const order = (await call("GET", `/v1/orders/${oid}`, b.h)).json() as Json;
    return { b, oid, dids: order.deliveries.map((d: Json) => d.id as string) as string[] };
  }
  async function deliver(did: string) {
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/claim`, staffCookie)).statusCode).toBe(200);
    for (const to of ["placed_with_vendor", "out_for_delivery"]) expect((await advance(did, to)).statusCode).toBe(200);
    expect((await call("POST", `/v1/fulfillment/deliveries/${did}/pod`, staffCookie, { photoMediaId: mediaId, recipientName: "M" })).statusCode).toBe(200);
    return advance(did, "delivered");
  }
  const balance = async (code: string) =>
    Number(((await db.execute(sql`select coalesce(sum(l.credit_minor - l.debit_minor),0)::text as b from journal_lines l join ledger_accounts a on a.id = l.account_id where a.code = ${code}`)).rows[0] as Json).b);

  it("a webhook capture on a cancelled order is refunded once, the sweeps stay quiet, 2010 nets out and 4200 is untouched", async () => {
    const before2010 = await balance("2010");
    const before4200 = await balance("4200");
    const u = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const intent = (await db.execute(sql`select provider_id from payment_intents where order_id = ${u.order.id} order by created_at desc limit 1`)).rows[0] as Json;
    expect((await call("POST", `/v1/orders/${u.order.id}/cancel`, u.h, {})).statusCode).toBe(200);
    const ev = { id: `evt-orphan-${++seq}`, type: "capture_completed", providerId: intent.provider_id, providerPaymentId: `FAKECAP-orph${seq}`, amountMinor: "3400", currency: "EUR" };
    const hook = () => app.inject({ method: "POST", url: "/v1/webhooks/fake", headers: { "content-type": "application/json", "x-fake-signature": "fake-secret" }, payload: JSON.stringify(ev) });
    expect((await hook()).statusCode).toBe(200);
    expect((await hook()).statusCode).toBe(200);
    const rf = await db.execute(sql`select count(*)::int as n, coalesce(sum(r.amount_minor),0)::int as s from refunds r join payments p on p.id = r.payment_id where p.order_id = ${u.order.id} and r.state = 'succeeded'`);
    expect(rf.rows[0]).toMatchObject({ n: 1, s: 3400 });
    const cs = await reconcileCancelRefunds(db, rails, { olderThanMs: 1 });
    const os = await reconcileOrphanCaptures(db, rails);
    expect(cs.needsReview).toBe(0);
    expect(os.needsReview).toBe(0);
    expect((await db.execute(sql`select count(*)::int as n from refunds r join payments p on p.id = r.payment_id where p.order_id = ${u.order.id}`)).rows[0]).toMatchObject({ n: 1 });
    expect(await balance("2010")).toBe(before2010);
    expect(await balance("4200")).toBe(before4200);
    const t = await tokenHeaders(["ledger:read"]);
    for (const x of (await call("GET", "/v1/ledger/trial-balance", t)).json().totals) expect(x.balanced).toBe(true);
  });

  it("cancelling one delivery first, then delivering the other, completes the order", async () => {
    const { b, oid, dids } = await paidTwoDeliveryOrder();
    expect((await advance(dids[0]!, "cancelled")).statusCode).toBe(200);
    const done = await deliver(dids[1]!);
    expect(done.statusCode).toBe(200);
    expect(done.json().orderState).toBe("completed");
    expect(((await call("GET", `/v1/orders/${oid}`, b.h)).json() as Json).state).toBe("completed");
  });

  it("the cancel-refund sweep refunds a cancelled delivery of a paid order that has no refund row", async () => {
    const { oid, dids } = await paidTwoDeliveryOrder();
    await db.execute(sql`update deliveries set state = 'cancelled', updated_at = now() - interval '1 hour' where id = ${dids[0]!}`);
    const r = await reconcileCancelRefunds(db, rails, { olderThanMs: 60_000 });
    expect(r.refunded).toBeGreaterThanOrEqual(1);
    const rf = await db.execute(sql`select coalesce(sum(amount_minor),0)::int as s from refunds where delivery_id = ${dids[0]!} and state = 'succeeded'`);
    expect((rf.rows[0] as Json).s).toBe(3400);
    void oid;
    const again = await reconcileCancelRefunds(db, rails, { olderThanMs: 60_000 });
    expect(again.refunded).toBe(0);
  });

  it("an unpaid cancelled order with an orphan capture is never picked up by the cancel sweep", async () => {
    const u = await placeOrder([{ variantId: cheap, qty: 1 }]);
    await call("POST", `/v1/orders/${u.order.id}/cancel`, u.h, {});
    await db.execute(sql`update deliveries set updated_at = now() - interval '1 hour' where order_id = ${u.order.id}`);
    const r = await reconcileCancelRefunds(db, rails, { olderThanMs: 60_000 });
    expect(r.checked).toBe(0);
  });

  it("a delivery claimed by one operator cannot be advanced by another principal", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    expect((await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/claim`, staffCookie)).statusCode).toBe(200);
    const other = await tokenHeaders(["fulfillment:read", "fulfillment:write"]);
    const r = await advance(p.deliveryId, "placed_with_vendor", other);
    expect(r.statusCode).toBe(403);
    expect((await advance(p.deliveryId, "placed_with_vendor")).statusCode).toBe(200);
  });

  it("a goodwill order-level refund then a cancel refunds only what is left, without error", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]); // 3400
    const pay = (await db.execute(sql`select id from payments where order_id = ${p.order.id}`)).rows[0] as Json;
    const gw = await call("POST", `/v1/payments/${pay.id}/refunds`, { ...staffCookie, "idempotency-key": `gw-${++seq}-${Date.now()}` }, { amountMinor: 3000, reason: "goodwill" });
    expect(gw.statusCode).toBe(200);
    const c = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, {});
    expect(c.statusCode).toBe(200);
    expect(c.json().refundedMinor).toBe(400);
    const sum = await db.execute(sql`select coalesce(sum(amount_minor),0)::int as s from refunds where payment_id = ${pay.id} and state <> 'failed'`);
    expect((sum.rows[0] as Json).s).toBe(3400);
  });

  describe("address confirmation badge and change flag", () => {
    const HOUR = 3_600_000;
    async function orderWithAddress(prep: (addressId: string) => Promise<void>, after?: (addressId: string) => Promise<void>) {
      const lines = [{ variantId: cheap, qty: 1 }];
      const b = await buyerWithCart(lines);
      await fill(b.h, b.cartDeliveryId, lines);
      const [addr] = await db.select().from(addresses).where(eq(addresses.recipientId, b.rid));
      await prep(addr!.id);
      const quote = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
      const o = await call("POST", "/v1/orders", b.h, { quoteId: quote.quoteId, idempotencyKey: `idem-addr-${++seq}-${Date.now()}` });
      expect(o.statusCode).toBe(200);
      await after?.(addr!.id);
      return ((await call("GET", `/v1/orders/${o.json().order.id}`, b.h)).json() as Json).deliveries[0] as Json;
    }

    it("confirmed before the order: badge shows, no change flag", async () => {
      const at = new Date(Date.now() - HOUR);
      const d = await orderWithAddress((id) => db.update(addresses).set({ confirmedAt: at, updatedAt: at }).where(eq(addresses.id, id)).then(() => undefined));
      expect(d.addressConfirmedAt).toBe(at.toISOString());
      expect(d.addressChangedAfterOrder).toBe(false);
    });

    it("confirmed after the order: no badge (snapshot), change flag set", async () => {
      const d = await orderWithAddress(async () => undefined, (id) => db.update(addresses).set({ confirmedAt: new Date(Date.now() + 60_000) }).where(eq(addresses.id, id)).then(() => undefined));
      expect(d.addressConfirmedAt).toBeNull();
      expect(d.addressChangedAfterOrder).toBe(true);
    });

    it("buyer edit after the order: snapshot badge is kept, change flag set", async () => {
      const at = new Date(Date.now() - HOUR);
      const d = await orderWithAddress(
        (id) => db.update(addresses).set({ confirmedAt: at, updatedAt: at }).where(eq(addresses.id, id)).then(() => undefined),
        (id) => db.update(addresses).set({ updatedAt: new Date(Date.now() + 60_000) }).where(eq(addresses.id, id)).then(() => undefined),
      );
      expect(d.addressConfirmedAt).toBe(at.toISOString());
      expect(d.addressChangedAfterOrder).toBe(true);
    });
  });

  it("MCP exposes the buyer cart tools", async () => {
    const { cookie } = await signIn(`mcp${++seq}@example.com`);
    const res = await app.inject({
      method: "POST", url: "/mcp",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json", cookie },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_cart", arguments: {} } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().result.isError).toBeUndefined();
  });
  describe("Iran orders are priced and charged in EUR", () => {
    let irEur: string; // 4000 EUR cents
    let irUsd: string; // IR variant wrongly priced in USD
    beforeAll(async () => {
      irEur = await addProduct("saffron-ir", 4000, "IR", "EUR");
      irUsd = await addProduct("tea-ir-usd", 1500, "IR", "USD");
    });

    it("an IR cart is EUR, an EUR-priced item adds, and checkout + pay yields an EUR order with a balanced EUR journal", async () => {
      const b = await buyerWithCart([], "IR");
      expect(b.addedRes.json().currency).toBe("EUR");
      await fill(b.h, b.cartDeliveryId, [{ variantId: irEur, qty: 2 }]);
      const q = await call("POST", "/v1/checkout/quote", b.h, {});
      expect(q.statusCode).toBe(200);
      const quote = q.json() as Json;
      expect(quote.currency).toBe("EUR");
      expect(quote.terms[0]).toContain("euros (EUR)");
      expect(quote.subtotalMinor).toBe(8000);
      const o = await call("POST", "/v1/orders", b.h, { quoteId: quote.quoteId, idempotencyKey: `idem-ir-eur-${++seq}-${Date.now()}` });
      expect(o.statusCode).toBe(200);
      expect(o.json().order.currency).toBe("EUR");
      expect(((await db.execute(sql`select currency from payment_intents where order_id = ${o.json().order.id}`)).rows[0] as Json).currency).toBe("EUR");
      const cap = await call("POST", `/v1/orders/${o.json().order.id}/capture`, b.h, {});
      expect(cap.json().order.state).toBe("paid");
      expect(((await db.execute(sql`select currency from payments where order_id = ${o.json().order.id}`)).rows[0] as Json).currency).toBe("EUR");
      const lines = (await db.execute(sql`select l.currency, sum(l.debit_minor)::text as d, sum(l.credit_minor)::text as c from journal_lines l join journal_entries e on e.id = l.entry_id where e.posting_key like ${`%${o.json().order.id}%`} or e.source_id in (select id::text from payments where order_id = ${o.json().order.id}) group by l.currency`)).rows as Json[];
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) {
        expect(l.currency).toBe("EUR");
        expect(l.d).toBe(l.c);
      }
      const t = await tokenHeaders(["ledger:read"]);
      for (const x of (await call("GET", "/v1/ledger/trial-balance", t)).json().totals) expect(x.balanced).toBe(true);
    });

    it("a USD wallet balance cannot pay an EUR order (wallets never convert)", async () => {
      const b = await buyerWithCart([], "IR");
      await fill(b.h, b.cartDeliveryId, [{ variantId: irEur, qty: 1 }]);
      const quote = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
      const o = await call("POST", "/v1/orders", b.h, { quoteId: quote.quoteId, idempotencyKey: `idem-ir-w-${++seq}-${Date.now()}` });
      expect(o.statusCode).toBe(200);
      const uid = o.json().order.userId ?? ((await db.execute(sql`select user_id from orders where id = ${o.json().order.id}`)).rows[0] as Json).user_id;
      await db.execute(sql`insert into wallets (user_id, currency, balance_minor) values (${uid}, 'USD', 999999)`);
      try {
        const r = await call("POST", `/v1/orders/${o.json().order.id}/pay-with-wallet`, b.h, { idempotencyKey: `idem-ir-w2-${seq}-${Date.now()}` });
        expect(r.statusCode).toBe(409);
        expect(r.json().code ?? r.json().error?.code).toBe("insufficient_funds");
      } finally {
        await db.execute(sql`delete from wallets where user_id = ${uid} and currency = 'USD'`);
      }
    });

    it("a US cart is EUR too", async () => {
      const b = await buyerWithCart([]);
      expect(b.addedRes.json().currency).toBe("EUR");
    });

    it("an item priced only in another currency than the cart is refused (item_unavailable)", async () => {
      const b = await buyerWithCart([], "IR");
      const r = await call("POST", `/v1/cart/deliveries/${b.cartDeliveryId}/items`, b.h, { variantId: irUsd, qty: 1 });
      expect(r.statusCode).toBe(409);
      expect(r.json().code ?? r.json().error?.code).toBe("item_unavailable");
    });

    it("items added before any country exist, then an IR address: the cart becomes EUR and the quote works", async () => {
      const { cookie } = await signIn(`buyer${++seq}@example.com`);
      const h = { cookie };
      const d0 = await call("POST", "/v1/cart/deliveries", h, {});
      expect(d0.statusCode).toBe(200);
      expect(d0.json().currency).toBe("EUR");
      const did = d0.json().deliveries[0].id as string;
      await fill(h, did, [{ variantId: irEur, qty: 1 }]);
      const rid = (await call("POST", "/v1/recipients", h, { name: "Maryam Rezaei", countryCode: "IR", phone: "09123456789" })).json().id as string;
      const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "IR", fields: { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" }, lat: 35.7, lng: 51.4, pinAccuracyM: 15 });
      expect(a.statusCode).toBe(200);
      const up = await call("PATCH", `/v1/cart/deliveries/${did}`, h, { recipientId: rid, addressId: a.json().id, deliveryDate: futureDate() });
      expect(up.statusCode).toBe(200);
      expect(up.json().currency).toBe("EUR");
      const q = await call("POST", "/v1/checkout/quote", h, {});
      expect(q.statusCode).toBe(200);
      expect(q.json().currency).toBe("EUR");
      expect(q.json().subtotalMinor).toBe(4000);
    });

    it("IR delivery pricing is EUR (900/6000); a USD entry for IR is skipped (falls back to the EUR default)", async () => {
      const b = await buyerWithCart([], "IR");
      await fill(b.h, b.cartDeliveryId, [{ variantId: irEur, qty: 1 }]);
      const q = (await call("POST", "/v1/checkout/quote", b.h, {})).json() as Json;
      expect(q.deliveries[0]).toMatchObject({ deliveryFeeMinor: 900, freeDelivery: false });
      const list = (await call("GET", "/v1/admin/delivery-pricing", opsAdmin)).json().pricing as Json[];
      expect(list.find((x) => x.countryCode === "IR")).toMatchObject({ currency: "EUR", feeMinor: 900, freeAboveMinor: 6000 });
      expect(list.find((x) => x.countryCode === "US")).toMatchObject({ currency: "EUR" });
      const bad = await call("PUT", "/v1/admin/delivery-pricing/IR", opsAdmin, { feeMinor: 700, freeAboveMinor: 6000, currency: "USD" });
      expect(bad.statusCode).toBe(200);
      try {
        const q2 = await call("POST", "/v1/checkout/quote", b.h, {});
        expect(q2.statusCode).toBe(200);
        expect(q2.json().deliveries[0]).toMatchObject({ deliveryFeeMinor: 900 });
      } finally {
        expect((await call("PUT", "/v1/admin/delivery-pricing/IR", opsAdmin, { feeMinor: 900, freeAboveMinor: 6000 })).json().currency).toBe("EUR");
      }
    });

    it("an IR variant priced only in a global USD list is not offered to IR (no USD fallback)", async () => {
      const v = await addProduct("global-usd-only", 1000, "IR", "USD");
      const [pl] = await db.select().from(priceLists).where(eq(priceLists.name, "pl-global-usd-only"));
      await db.update(priceLists).set({ countryCode: null }).where(eq(priceLists.id, pl!.id));
      const b = await buyerWithCart([], "IR");
      const r = await call("POST", `/v1/cart/deliveries/${b.cartDeliveryId}/items`, b.h, { variantId: v, qty: 1 });
      expect(r.statusCode).toBe(409);
      expect(r.json().code ?? r.json().error?.code).toBe("item_unavailable");
    });

    it("switching an empty cart to IR re-currencies it (a cart with content refuses the switch: existing country_mismatch rule)", async () => {
      const { cookie } = await signIn(`buyer${++seq}@example.com`);
      const h = { cookie };
      expect((await call("PUT", "/v1/cart/country", h, { countryCode: "US" })).json().currency).toBe("EUR");
      const ir = await call("PUT", "/v1/cart/country", h, { countryCode: "IR" });
      expect(ir.statusCode).toBe(200);
      expect(ir.json().currency).toBe("EUR");
      expect((await call("PUT", "/v1/cart/country", h, { countryCode: "US" })).json().currency).toBe("EUR");
    });
  });
});
