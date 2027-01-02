import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, auditLog, countries, createDb, deliveryWindows, notificationsOutbox, orders, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations, users, careIssues, payments,
} from "@snapremote/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { GUEST_ROUTES } from "@snapremote/schemas";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { anonymousSignInsPerIpHour } from "../src/auth/auth.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { drainOutbox } from "../src/notifications/drain.js";
import { toOutboxItem } from "../src/routes/notifications.js";
import { deleteStaleGuests } from "../src/auth/guest.js";
import { anonymise } from "../src/routes/account.js";
import { toolVisible } from "../src/mcp.js";
import { routeImpls as allRoutes } from "../src/routes/index.js";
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
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("guest checkout", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let usWindow: string;
  let roses: string;
  let seq = 0;

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const futureDate = (days = 10) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

  async function guest() {
    const res = await call("POST", "/v1/auth/sign-in/anonymous", {}, {});
    expect(res.statusCode).toBe(200);
    return { cookie: cookiesOf(res) };
  }
  async function acceptPolicies(h: Record<string, string>) {
    const pols = (await app.inject({ method: "GET", url: "/v1/policies" })).json().policies as { kind: string; version: string }[];
    const acc = await call("POST", "/v1/policies/accept", h, { kinds: pols.map((x) => x.kind), versions: Object.fromEntries(pols.map((x) => [x.kind, x.version])) });
    expect(acc.statusCode).toBe(200);
  }
  async function otpSignIn(email: string, cookie?: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE, ...(cookie ? { cookie } : {}) } });
    expect(ok.statusCode).toBe(200);
    return { cookie: cookiesOf(ok) };
  }
  async function cartAndQuote(h: Record<string, string>) {
    const rid = (await call("POST", "/v1/recipients", h, { name: "Jamie Carter", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    expect(a.statusCode).toBe(200);
    const added = await call("POST", "/v1/cart/deliveries", h, { recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), windowId: usWindow });
    expect(added.statusCode).toBe(200);
    const cd = added.json().deliveries[0].id as string;
    expect((await call("POST", `/v1/cart/deliveries/${cd}/items`, h, { variantId: roses, qty: 2 })).statusCode).toBe(200);
    const q = await call("POST", "/v1/checkout/quote", h, {});
    expect(q.statusCode).toBe(200);
    return q.json().quoteId as string;
  }
  const order = (h: Record<string, string>, quoteId: string, receiptEmail?: string) =>
    call("POST", "/v1/orders", h, { quoteId, idempotencyKey: `idem-key-${++seq}-${Date.now()}`, ...(receiptEmail ? { receiptEmail, buyerName: "Guest Buyer" } : {}) });
  /** A guest session that has placed and paid an order with the given receipt email. */
  async function paidGuestOrder(receiptEmail: string) {
    const h = await guest();
    await acceptPolicies(h);
    const quoteId = await cartAndQuote(h);
    const o = await order(h, quoteId, receiptEmail);
    expect(o.statusCode).toBe(200);
    const id = o.json().order.id as string;
    expect((await call("POST", `/v1/orders/${id}/capture`, h, {})).statusCode).toBe(200);
    return { h, id };
  }

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    const rails = new Rails([new FakeRail({ webhookSecret: "fake-secret" })], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes: ["areas:read", "areas:write", "countries:read", "countries:write"] });
    opsAdmin = { authorization: `Bearer ${t.token}` };
    const res = await call("POST", "/v1/admin/service-areas", opsAdmin, { countryCode: "US", slug: "us-all", name: { en: "us-all" }, timezone: "UTC" });
    expect(res.statusCode).toBe(200);
    const area = res.json().id as string;
    await call("PUT", `/v1/admin/service-areas/${area}/delivery-days`, opsAdmin, { days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, cutoffTime: "23:59", leadDays: 0, active: true })) });
    await call("PUT", `/v1/admin/service-areas/${area}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, area)))[0]!.id;
    const [p] = await db.insert(products).values({ slug: "roses", status: "published", unit: "each" }).returning();
    await db.insert(productTranslations).values({ productId: p!.id, locale: "en", name: "roses", approved: true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode: "US", available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: "SKU-roses", name: "roses", active: true }).returning();
    const [pl] = await db.insert(priceLists).values({ name: "pl-roses", currency: "EUR", countryCode: "US", version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: 2500n, currency: "EUR" });
    roses = v!.id;
    await db.update(countries).set({ enabled: true }).where(eq(countries.code, "SE"));
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  it("guest: session is a flagged buyer; no receipt email = 400; with email, pay, receipt goes to it with a tracking link", async () => {
    const h = await guest();
    const who = (await call("GET", "/v1/whoami", h)).json();
    expect(who).toMatchObject({ type: "user", anonymous: true, email: null, scopes: [] });
    const [u] = await db.select().from(users).where(eq(users.id, who.id));
    expect(u).toMatchObject({ kind: "buyer", isAnonymous: true });
    await acceptPolicies(h);
    const quoteId = await cartAndQuote(h);

    const missing = await order(h, quoteId);
    expect(missing.statusCode).toBe(400);
    expect(missing.json().code).toBe("receipt_email_required");
    // B2: a guest must give a buyer name
    const noName = await call("POST", "/v1/orders", h, { quoteId, idempotencyKey: `idem-noname-${Date.now()}`, receiptEmail: "x@example.com" });
    expect([noName.statusCode, noName.json().code]).toEqual([400, "buyer_name_required"]);
    expect((await order(h, quoteId, "not-an-email")).statusCode).toBe(400);

    const o = await order(h, quoteId, "Guest.Buyer@Example.com");
    expect(o.statusCode).toBe(200);
    expect(o.json().order.receiptEmail).toBe("guest.buyer@example.com");
    const id = o.json().order.id as string;
    expect((await call("POST", `/v1/orders/${id}/capture`, h, {})).statusCode).toBe(200);
    expect((await call("GET", `/v1/orders/${id}`, h)).json().state).toBe("paid");
    expect((await call("GET", "/v1/orders", h)).json().orders.map((x: Json) => x.id)).toContain(id);

    const [mail] = await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.dedupeKey, `order_confirmed:${id}`));
    expect(mail).toMatchObject({ template: "order_confirmed_guest", toAddress: "guest.buyer@example.com" });
    const data = mail!.payload as { trackingUrl: string; signInUrl: string };
    expect(data.trackingUrl).toMatch(/\/t\/[\w-]+$/);
    expect(data.signInUrl).toMatch(/\/account$/);
    // the link in the email really tracks the delivery, with no session
    const token = data.trackingUrl.split("/t/")[1]!;
    expect((await app.inject({ url: `/v1/tracking/${token}` })).statusCode).toBe(200);
  });

  it("a signed-in buyer defaults the receipt to the account email", async () => {
    const h = await otpSignIn("regular@example.com");
    await acceptPolicies(h);
    const o = await order(h, await cartAndQuote(h));
    expect(o.statusCode).toBe(200);
    expect(o.json().order.receiptEmail).toBe("regular@example.com");
  });

  it("guest is blocked from account-only routes with 403 account_required", async () => {
    const h = await guest();
    const blocked: [string, string, unknown?][] = [
      ["GET", "/v1/wallet"],
      ["GET", "/v1/referral"],
      ["GET", "/v1/subscriptions"],
      ["GET", "/v1/account"],
      ["GET", "/v1/account/export"],
      ["GET", "/v1/notifications/preferences"],
      ["GET", "/v1/reviews/mine"],
    ];
    for (const [m, url, body] of blocked) {
      const r = await call(m as "GET", url, h, body);
      expect([m + " " + url, r.statusCode, r.json().code]).toEqual([m + " " + url, 403, "account_required"]);
    }
    // while the shopping routes work
    expect((await call("GET", "/v1/cart", h)).statusCode).toBe(200);
    expect((await call("GET", "/v1/orders", h)).statusCode).toBe(200);
  });

  it("same browser: signing in moves the guest's orders to the account and audits it", async () => {
    const { h, id } = await paidGuestOrder("samebrowser@example.com");
    const { cookie } = await otpSignIn("samebrowser@example.com", h.cookie);
    const mine = (await call("GET", "/v1/orders", { cookie })).json().orders.map((x: Json) => x.id);
    expect(mine).toContain(id);
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    const [u] = await db.select().from(users).where(eq(users.email, "samebrowser@example.com"));
    expect(o!.userId).toBe(u!.id);
    expect(u!.isAnonymous).toBe(false);
    const [a] = await db.select().from(auditLog).where(eq(auditLog.action, "auth.guest_link")).orderBy(desc(auditLog.createdAt)).limit(1);
    expect(a).toBeTruthy();
  });

  it("basket-first: add with no recipient/address/date, then quote/order refuse with delivery_incomplete naming the field", async () => {
    const h = await guest();
    await acceptPolicies(h);
    const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US" });
    expect(added.statusCode).toBe(200);
    expect(added.json().countryCode).toBe("US");
    const cd = added.json().deliveries[0].id as string;
    expect(added.json().deliveries[0].recipientId).toBeNull();
    const it = await call("POST", `/v1/cart/deliveries/${cd}/items`, h, { variantId: roses, qty: 2 });
    expect(it.statusCode).toBe(200);
    // Priced from the cart country, with no address yet.
    expect(it.json().deliveries[0].items[0].unitPriceMinor).toBe(2500);
    expect(it.json().subtotalMinor).toBe(5000);
    const q = await call("POST", "/v1/checkout/quote", h, {});
    expect(q.statusCode).toBe(409);
    expect(q.json().code).toBe("delivery_incomplete");
    expect(JSON.stringify(q.json())).toMatch(/recipient/i);
    // Choose the recipient and address, then the date; the missing piece is named each time.
    const rid = (await call("POST", "/v1/recipients", h, { name: "Late Pick", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    const patched = await call("PATCH", `/v1/cart/deliveries/${cd}`, h, { recipientId: rid, addressId: a.json().id });
    expect(patched.statusCode).toBe(200);
    const q2 = await call("POST", "/v1/checkout/quote", h, {});
    expect(q2.statusCode).toBe(409);
    expect(JSON.stringify(q2.json())).toMatch(/delivery_incomplete/);
    expect(JSON.stringify(q2.json())).toMatch(/date/i);
    const done = await call("PATCH", `/v1/cart/deliveries/${cd}`, h, { deliveryDate: futureDate(), windowId: usWindow });
    expect(done.statusCode).toBe(200);
    expect((await call("POST", "/v1/checkout/quote", h, {})).statusCode).toBe(200);
  });

  it("basket-first: an address in another country than the cart is refused with 409 country_mismatch", async () => {
    const h = await guest();
    const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US" });
    const cd = added.json().deliveries[0].id as string;
    const rid = (await call("POST", "/v1/recipients", h, { name: "Swede", countryCode: "SE", phone: "+46701234567" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "SE", fields: { street: "Storgatan 1", postalCode: "111 22", city: "Stockholm" } });
    expect(a.statusCode).toBe(200);
    const r = await call("PATCH", `/v1/cart/deliveries/${cd}`, h, { recipientId: rid, addressId: a.json().id });
    expect(r.statusCode).toBe(409);
    expect(JSON.stringify(r.json())).toMatch(/country_mismatch/);
  });

  it("basket-first: set_cart_country re-bases an empty basket, refuses with 409 once a delivery has an address", async () => {
    const h = await guest();
    const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US" });
    const cd = added.json().deliveries[0].id as string;
    const sw = await call("PUT", "/v1/cart/country", h, { countryCode: "SE" });
    expect(sw.statusCode).toBe(200);
    expect(sw.json().countryCode).toBe("SE");
    expect(sw.json().deliveries).toEqual([]);
    // add_cart_delivery with a country also follows while the basket is empty
    const again = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US" });
    expect(again.json().countryCode).toBe("US");
    const cd2 = again.json().deliveries[0].id as string;
    expect(cd2).not.toBe(cd);
    const rid = (await call("POST", "/v1/recipients", h, { name: "Addr Holder", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    expect((await call("PATCH", `/v1/cart/deliveries/${cd2}`, h, { recipientId: rid, addressId: a.json().id })).statusCode).toBe(200);
    const refused = await call("PUT", "/v1/cart/country", h, { countryCode: "SE" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe("country_mismatch");
  });

  it("basket-first: set_cart_country strict on a basket with items is 409 and keeps the items", async () => {
    const h = await guest()
    const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US" })
    const cd = added.json().deliveries[0].id as string
    expect((await call("POST", `/v1/cart/deliveries/${cd}/items`, h, { variantId: roses, qty: 1 })).statusCode).toBe(200)
    const r = await call("PUT", "/v1/cart/country", h, { countryCode: "SE" })
    expect(r.statusCode).toBe(409)
    expect(r.json().code).toBe("country_mismatch")
    const cart = await call("GET", "/v1/cart", h)
    expect(cart.json().countryCode).toBe("US")
    expect(cart.json().deliveries[0].items).toHaveLength(1)
    expect(cart.json().deliveries[0].items[0].productName).toBeDefined()
  });

  it("basket-first: a null-country cart takes its country from an existing delivery address, not the shop country", async () => {
    const h = await guest();
    const added = await call("POST", "/v1/cart/deliveries", h, {});
    expect(added.json().countryCode).toBeNull();
    const cd = added.json().deliveries[0].id as string;
    const rid = (await call("POST", "/v1/recipients", h, { name: "Null Cart", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    // Clear the country the address check set, as a legacy cart would have it
    await db.execute(sql`update carts set country_code = null where id = (select cart_id from cart_deliveries where id = ${cd})`);
    await db.execute(sql`update cart_deliveries set recipient_id = ${rid}, address_id = ${a.json().id} where id = ${cd}`);
    const r = await call("POST", "/v1/cart/deliveries", h, { countryCode: "SE" });
    expect(r.statusCode).toBe(200);
    expect(r.json().countryCode).toBe("US");
  });

  it("basket-first: deleting an address or recipient clears it from the open cart so the quote says delivery_incomplete", async () => {
    for (const what of ["address", "recipient"] as const) {
      const h = await guest();
      await acceptPolicies(h);
      const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US" });
      const cd = added.json().deliveries[0].id as string;
      await call("POST", `/v1/cart/deliveries/${cd}/items`, h, { variantId: roses, qty: 1 });
      const rid = (await call("POST", "/v1/recipients", h, { name: "Soon Gone", countryCode: "US", phone: "+12025550123" })).json().id as string;
      const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
      const p = await call("PATCH", `/v1/cart/deliveries/${cd}`, h, { recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), windowId: usWindow });
      expect(p.statusCode).toBe(200);
      expect((await call("POST", "/v1/checkout/quote", h, {})).statusCode).toBe(200);
      const del = await call("DELETE", what === "address" ? `/v1/addresses/${a.json().id}` : `/v1/recipients/${rid}`, h);
      expect(del.statusCode).toBe(200);
      const cart = (await call("GET", "/v1/cart", h)).json();
      expect(cart.deliveries[0].addressId).toBeNull();
      if (what === "recipient") expect(cart.deliveries[0].recipientId).toBeNull();
      const q = await call("POST", "/v1/checkout/quote", h, {});
      expect(q.statusCode).toBe(409);
      expect(q.json().code).toBe("delivery_incomplete");
    }
  });

  it("basket-first: quote asserts every delivery address is in the cart country (409 country_mismatch)", async () => {
    const h = await guest();
    const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US" });
    const cd = added.json().deliveries[0].id as string;
    await call("POST", `/v1/cart/deliveries/${cd}/items`, h, { variantId: roses, qty: 1 });
    const rid = (await call("POST", "/v1/recipients", h, { name: "Drift", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    expect((await call("PATCH", `/v1/cart/deliveries/${cd}`, h, { recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), windowId: usWindow })).statusCode).toBe(200);
    await db.execute(sql`update carts set country_code = 'SE' where id = (select cart_id from cart_deliveries where id = ${cd})`);
    const q = await call("POST", "/v1/checkout/quote", h, {});
    expect(q.statusCode).toBe(409);
    expect(q.json().code).toBe("country_mismatch");
  });

  it("basket-first: linking a guest to an account moves its recipients and addresses too", async () => {
    const h = await guest();
    const rid = (await call("POST", "/v1/recipients", h, { name: "Saved Guest", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "9 Oak St", city: "Austin", state: "TX", zip: "78701" } });
    expect(a.statusCode).toBe(200);
    const email = `link-addr-${Date.now()}@example.com`;
    const { cookie } = await otpSignIn(email, h.cookie);
    const list = (await call("GET", "/v1/recipients", { cookie })).json().recipients as Json[];
    const mine = list.find((r) => r.id === rid);
    expect(mine).toBeTruthy();
    expect(mine!.addresses.map((x: Json) => x.id)).toContain(a.json().id);
  });

  it("list_cities is public and has the popular chips per country", async () => {
    const ir = (await app.inject({ method: "GET", url: "/v1/cities?countryCode=IR" })).json().cities as Json[];
    expect(ir.filter((c) => c.popular).sort((x, y) => x.popular - y.popular).map((c) => c.value)).toEqual(["Tehran", "Karaj"]);
    expect(ir.length).toBeGreaterThanOrEqual(2);
    expect(ir[0]).toMatchObject({ lat: expect.any(Number), lng: expect.any(Number), fill: { province: "Tehran" } });
    const us = (await app.inject({ method: "GET", url: "/v1/cities?countryCode=US" })).json().cities as Json[];
    expect(us[0].value).toBe("New York");
    expect(us[0].fill).toEqual({ state: "NY" });
    expect(us.find((c) => c.value === "Seattle")!.popular).toBeNull();
  });

  async function claimUrlOf(id: string) {
    const [mail] = await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.dedupeKey, `order_confirmed:${id}`));
    return (mail!.payload as { claimUrl: string }).claimUrl.split("/claim/")[1]!;
  }

  it("M2: signing in elsewhere with the receipt email no longer auto-claims; a signed single-use token does", async () => {
    const { id } = await paidGuestOrder("elsewhere@example.com");
    const { cookie } = await otpSignIn("elsewhere@example.com");
    expect((await call("GET", "/v1/orders", { cookie })).json().orders.map((x: Json) => x.id)).not.toContain(id);
    const token = await claimUrlOf(id);
    // a guest session cannot claim
    const g = await guest();
    const denied = await call("POST", "/v1/account/claim-guest-orders", g, { token });
    expect([denied.statusCode, denied.json().code]).toEqual([403, "account_required"]);
    const bad = await call("POST", "/v1/account/claim-guest-orders", { cookie }, { token: "x".repeat(40) });
    expect(bad.statusCode).toBe(404);
    const ok = await call("POST", "/v1/account/claim-guest-orders", { cookie }, { token });
    expect([ok.statusCode, ok.json().claimed]).toEqual([200, 1]);
    expect((await call("GET", "/v1/orders", { cookie })).json().orders.map((x: Json) => x.id)).toContain(id);
    const [u] = await db.select().from(users).where(eq(users.email, "elsewhere@example.com"));
    expect((await db.select().from(orders).where(eq(orders.id, id)))[0]!.userId).toBe(u!.id);
    expect((await db.select().from(auditLog).where(and(eq(auditLog.action, "auth.guest_orders_claim"), eq(auditLog.actorId, u!.id)))).length).toBeGreaterThan(0);
    // replay by the same account is a no-op; another account is refused
    expect((await call("POST", "/v1/account/claim-guest-orders", { cookie }, { token })).json().claimed).toBe(0);
    const other = await otpSignIn("someone-else@example.com");
    expect((await call("POST", "/v1/account/claim-guest-orders", other, { token })).statusCode).toBe(410);
    // L1: tracking tokens were rotated, so the mailed link no longer works
    const mail = (await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.dedupeKey, `order_confirmed:${id}`)))[0]!;
    const tr = (mail.payload as { trackingUrl: string }).trackingUrl.split("/t/")[1]!;
    expect((await app.inject({ url: `/v1/tracking/${tr}` })).statusCode).toBe(404);
  });

  it("M2: an expired token is refused", async () => {
    const { id } = await paidGuestOrder("expired@example.com");
    const token = await claimUrlOf(id);
    await db.execute(sql`update guest_claim_tokens set expires_at = now() - interval '1 day' where receipt_email = 'expired@example.com'`);
    const { cookie } = await otpSignIn("expired@example.com");
    const r = await call("POST", "/v1/account/claim-guest-orders", { cookie }, { token });
    expect([r.statusCode, r.json().code]).toEqual([410, "claim_link_expired"]);
  });

  it("M3: linking a guest session moves only orders whose receipt email matches the new account", async () => {
    const h = await guest();
    await acceptPolicies(h);
    const mine = await order(h, await cartAndQuote(h), "link-mine@example.com");
    const theirs = await order(h, await cartAndQuote(h), "link-theirs@example.com");
    expect([mine.statusCode, theirs.statusCode]).toEqual([200, 200]);
    const { cookie } = await otpSignIn("link-mine@example.com", h.cookie);
    const ids = (await call("GET", "/v1/orders", { cookie })).json().orders.map((x: Json) => x.id);
    expect(ids).toContain(mine.json().order.id);
    expect(ids).not.toContain(theirs.json().order.id);
  });

  it("B1: guests cannot use the crypto or wallet rail; crypto routes are not guest routes", async () => {
    const h = await guest();
    await acceptPolicies(h);
    const quoteId = await cartAndQuote(h);
    for (const rail of ["crypto"]) {
      const r = await call("POST", "/v1/orders", h, { quoteId, idempotencyKey: `idem-rail-${rail}-${Date.now()}`, receiptEmail: "rail@example.com", buyerName: "Rail Guest", rail });
      // crypto is off on main (#79): rejected as unavailable; if enabled, guests get account_required
      expect([rail, [403, 409].includes(r.statusCode), ["account_required", "rail_unavailable"].includes(r.json().code)]).toEqual([rail, true, true]);
    }
    const o = await order(h, quoteId, "rail@example.com");
    const pay = await call("POST", `/v1/orders/${o.json().order.id}/pay`, h, { rail: "crypto" });
    expect([403, 409]).toContain(pay.statusCode);
    expect(["account_required", "rail_unavailable"]).toContain(pay.json().code);
    expect(GUEST_ROUTES.has("get_crypto_invoice")).toBe(false);
    expect(GUEST_ROUTES.has("simulate_crypto_payment")).toBe(false);
  });

  it("B2: the guest's buyer name is what gets screened and stored", async () => {
    const { h } = await paidGuestOrder("named@example.com");
    const who = (await call("GET", "/v1/whoami", h)).json();
    const [u] = await db.select().from(users).where(eq(users.id, who.id));
    expect(u!.name).toBe("Guest Buyer");
  });

  it("M1: a signed-in buyer's typed receiptEmail is ignored", async () => {
    const h = await otpSignIn("ignore-typed@example.com");
    await acceptPolicies(h);
    const o = await order(h, await cartAndQuote(h), "someone-else@example.com");
    expect(o.json().order.receiptEmail).toBe("ignore-typed@example.com");
  });

  it("M4/M5: stale order-less guests are deleted; erasing an account clears receipt emails and outbox rows", async () => {
    const stale = await guest();
    const sid = (await call("GET", "/v1/whoami", stale)).json().id as string;
    const { h, id } = await paidGuestOrder("keepme@example.com");
    const kid = (await call("GET", "/v1/whoami", h)).json().id as string;
    await db.execute(sql`update users set created_at = now() - interval '40 days' where id in (${sid}::uuid, ${kid}::uuid)`);
    expect(await deleteStaleGuests(db, 30)).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(users).where(eq(users.id, sid))).toHaveLength(0);
    expect(await db.select().from(users).where(eq(users.id, kid))).toHaveLength(1);
    const idx = await db.execute(sql`select 1 from pg_indexes where indexname = 'orders_receipt_email_idx'`);
    expect(idx.rows).toHaveLength(1);
    await anonymise(db, kid);
    expect((await db.select().from(orders).where(eq(orders.id, id)))[0]!.receiptEmail).toBeNull();
    const [mail] = await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.dedupeKey, `order_confirmed:${id}`));
    expect(mail!.toAddress).not.toBe("keepme@example.com");
    expect(mail!.payload).toEqual({});
  });

  it("tokens: claim and tracking links are stripped from the outbox once sent and masked in the staff view", async () => {
    const { id } = await paidGuestOrder("strip@example.com");
    const [before] = await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.dedupeKey, `order_confirmed:${id}`));
    expect(toOutboxItem(before!).payload).toMatchObject({ claimUrl: "[redacted]", trackingUrl: "[redacted]" });
    const sent: unknown[] = [];
    await drainOutbox(db, { sendMail: async (m: unknown) => void sent.push(m) } as never);
    const [after] = await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.dedupeKey, `order_confirmed:${id}`));
    expect(after!.status).toBe("sent");
    expect(after!.payload).not.toHaveProperty("claimUrl");
    expect(after!.payload).not.toHaveProperty("trackingUrl");
  });

  it("M6: a failing paid-notification cannot roll back the capture or its journal", async () => {
    await db.execute(sql`create or replace function fail_guest_mail() returns trigger language plpgsql as $$ begin if new.template = 'order_confirmed_guest' then raise exception 'mail boom'; end if; return new; end $$`);
    await db.execute(sql`create trigger fail_guest_mail before insert on notifications_outbox for each row execute function fail_guest_mail()`);
    try {
      const h = await guest();
      await acceptPolicies(h);
      const o = await order(h, await cartAndQuote(h), "boom@example.com");
      const id = o.json().order.id as string;
      expect((await call("POST", `/v1/orders/${id}/capture`, h, {})).statusCode).toBe(200);
      expect((await call("GET", `/v1/orders/${id}`, h)).json().state).toBe("paid");
      expect((await db.select().from(payments).where(eq(payments.orderId, id))).length).toBe(1);
      const j = await db.execute(sql`select count(*)::int as n from journal_entries where source_type = 'payment' and source_id in (select id::text from payments where order_id = ${id}::uuid)`);
      expect((j.rows[0] as { n: number }).n).toBeGreaterThan(0);
    } finally {
      await db.execute(sql`drop trigger if exists fail_guest_mail on notifications_outbox`);
      await db.execute(sql`drop function if exists fail_guest_mail()`);
    }
  });

  it("L1/L2: claiming moves care issues with their order and rekeys a colliding idempotency key", async () => {
    const { cookie } = await otpSignIn("l12@example.com");
    await acceptPolicies({ cookie });
    const key = `idem-collide-${Date.now()}`;
    const own = await call("POST", "/v1/orders", { cookie }, { quoteId: await cartAndQuote({ cookie }), idempotencyKey: key });
    expect(own.statusCode).toBe(200);
    const g = await guest();
    await acceptPolicies(g);
    const go = await call("POST", "/v1/orders", g, { quoteId: await cartAndQuote(g), idempotencyKey: key, receiptEmail: "l12@example.com", buyerName: "Guest Buyer" });
    expect(go.statusCode).toBe(200);
    const gid = go.json().order.id as string;
    expect((await call("POST", `/v1/orders/${gid}/capture`, g, {})).statusCode).toBe(200);
    const guestUid = (await call("GET", "/v1/whoami", g)).json().id as string;
    const [ci] = await db.insert(careIssues).values({ ref: `CI-${Date.now()}`, orderId: gid, userId: guestUid, category: "damaged", status: "open", subject: "wilted" } as never).returning();
    const token = await claimUrlOf(gid);
    const r = await call("POST", "/v1/account/claim-guest-orders", { cookie }, { token });
    expect([r.statusCode, r.json().claimed]).toEqual([200, 1]);
    const [u] = await db.select().from(users).where(eq(users.email, "l12@example.com"));
    expect((await db.select().from(orders).where(eq(orders.id, gid)))[0]!.userId).toBe(u!.id);
    expect((await db.select().from(careIssues).where(eq(careIssues.id, ci!.id)))[0]!.userId).toBe(u!.id);
    const keys = (await db.select({ k: orders.idempotencyKey }).from(orders).where(eq(orders.userId, u!.id))).map((x) => x.k);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("L4: MCP hides account-only tools from anonymous principals", () => {
    const impls = allRoutes;
    const anon = { type: "user", id: "x", email: null, scopes: [], anonymous: true } as never;
    const real = { type: "user", id: "y", email: "a@b.c", scopes: [], anonymous: false } as never;
    const wallet = impls.find((i) => i.def.name === "get_wallet" || i.def.scope === "self" && !GUEST_ROUTES.has(i.def.name ?? ""));
    expect(wallet).toBeTruthy();
    expect(toolVisible(wallet!, anon)).toBe(false);
    expect(toolVisible(wallet!, real)).toBe(wallet!.mcp ? true : false);
  });

  it("anonymous sign-in limit defaults to 120 an hour and is env-configurable", () => {
    expect(anonymousSignInsPerIpHour({})).toBe(120);
    expect(anonymousSignInsPerIpHour({ ANON_SIGNINS_PER_IP_HOUR: "5" })).toBe(5);
    expect(anonymousSignInsPerIpHour({ ANON_SIGNINS_PER_IP_HOUR: "abc" })).toBe(120);
  });

  it("anonymous sign-in is rate limited per IP (10 an hour here)", async () => {
    process.env.ANON_SIGNINS_PER_IP_HOUR = "10";
    const limited = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, rateLimit: true, trustProxy: 1 });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await limited.inject({ method: "POST", url: "/v1/auth/sign-in/anonymous", payload: {}, headers: { origin: BASE, "x-forwarded-for": "203.0.113.77" } })).statusCode);
      expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
      expect(codes.slice(10)).toEqual([429, 429]);
      // another IP is unaffected
      expect((await limited.inject({ method: "POST", url: "/v1/auth/sign-in/anonymous", payload: {}, headers: { origin: BASE, "x-forwarded-for": "203.0.113.78" } })).statusCode).toBe(200);
    } finally {
      delete process.env.ANON_SIGNINS_PER_IP_HOUR;
      await limited.close();
    }
  });
});
