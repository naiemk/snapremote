import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, auditLog, createDb, deliveryWindows, notificationsOutbox, orders, priceLists, prices, productCountries, productTranslations,
  productVariants, products, recipients, runMigrations, users,
} from "@snapremote/db";
import { and, desc, eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { claimGuestOrders } from "../src/auth/guest.js";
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
    const rid = (await call("POST", "/v1/recipients", h, { name: "Jamie Carter", countryCode: "US" })).json().id as string;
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
    call("POST", "/v1/orders", h, { quoteId, idempotencyKey: `idem-key-${++seq}-${Date.now()}`, ...(receiptEmail ? { receiptEmail } : {}) });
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
    const [pl] = await db.insert(priceLists).values({ name: "pl-roses", currency: "USD", countryCode: "US", version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: 2500n, currency: "USD" });
    roses = v!.id;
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

  it("other device: verified sign-in with the receipt email claims the guest's orders and recipients", async () => {
    const { id } = await paidGuestOrder("elsewhere@example.com");
    const { cookie } = await otpSignIn("elsewhere@example.com");
    expect((await call("GET", "/v1/orders", { cookie })).json().orders.map((x: Json) => x.id)).toContain(id);
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    const [u] = await db.select().from(users).where(eq(users.email, "elsewhere@example.com"));
    expect(o!.userId).toBe(u!.id);
    expect((await db.select().from(recipients).where(eq(recipients.userId, u!.id))).length).toBeGreaterThan(0);
    const [a] = await db.select().from(auditLog).where(and(eq(auditLog.action, "auth.guest_orders_claim"), eq(auditLog.actorId, u!.id)));
    expect(a).toBeTruthy();
  });

  it("never claims from a non-anonymous owner, and never for staff or unverified users", async () => {
    // an order owned by a real buyer whose receipt email is somebody else's address
    const owner = await otpSignIn("owner@example.com");
    await acceptPolicies(owner);
    const o = await order(owner, await cartAndQuote(owner), "victim@example.com");
    expect(o.statusCode).toBe(200);
    await otpSignIn("victim@example.com");
    const [row] = await db.select().from(orders).where(eq(orders.id, o.json().order.id));
    const [ownerRow] = await db.select().from(users).where(eq(users.email, "owner@example.com"));
    expect(row!.userId).toBe(ownerRow!.id);

    // staff: a guest order whose receipt email is a staff address
    expect(await seedBootstrapAdmin(db, "staff@example.com", "correct-horse-battery")).toBe("created");
    const { id } = await paidGuestOrder("staff@example.com");
    const [staff] = await db.select().from(users).where(eq(users.email, "staff@example.com"));
    expect(await claimGuestOrders(db, staff!)).toBe(0);
    expect((await db.select().from(orders).where(eq(orders.id, id)))[0]!.userId).not.toBe(staff!.id);

    // unverified buyer
    const { id: id2 } = await paidGuestOrder("unverified@example.com");
    const [nu] = await db.insert(users).values({ email: "unverified@example.com", name: "u", kind: "buyer", emailVerified: false } as never).returning();
    expect(await claimGuestOrders(db, nu!)).toBe(0);
    expect((await db.select().from(orders).where(eq(orders.id, id2)))[0]!.userId).not.toBe(nu!.id);
  });

  it("anonymous sign-in is rate limited per IP (10 an hour)", async () => {
    const limited = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, rateLimit: true, trustProxy: 1 });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await limited.inject({ method: "POST", url: "/v1/auth/sign-in/anonymous", payload: {}, headers: { origin: BASE, "x-forwarded-for": "203.0.113.77" } })).statusCode);
      expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
      expect(codes.slice(10)).toEqual([429, 429]);
      // another IP is unaffected
      expect((await limited.inject({ method: "POST", url: "/v1/auth/sign-in/anonymous", payload: {}, headers: { origin: BASE, "x-forwarded-for": "203.0.113.78" } })).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});
