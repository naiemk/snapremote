import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  alerts, apiTokens, fulfillmentAttempts, journalEntries, journalLines, orderItems, receiptCaptures, createDb, deliveryWindows, media, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations,
} from "@snapremote/db";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { evaluateAlerts } from "../src/alerts/engine.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping vendors-receipts tests:", (err as Error).message);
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

describe.skipIf(!available)("vendors, placement, receipts, COGS, overrun alert", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let staffCookie: Record<string, string>;
  let usArea: string;
  let usWindow: string;
  let cheap: string; // 2500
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
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  const futureDate = (days = 10) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

  async function addProduct(slug: string, amountMinor: number, countryCode: string) {
    const [p] = await db.insert(products).values({ slug, status: "published", unit: "each" }).returning();
    await db.insert(productTranslations).values({ productId: p!.id, locale: "en", name: slug, approved: true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode, available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `SKU-${slug}`, name: slug, active: true }).returning();
    const [pl] = await db.insert(priceLists).values({ name: `pl-${slug}`, currency: "EUR", countryCode, version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: BigInt(amountMinor), currency: "EUR" });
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

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    rails = new Rails([new FakeRail({ webhookSecret: "fake-secret" })], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    opsAdmin = await tokenHeaders(["areas:read", "areas:write", "countries:read", "countries:write", "vendors:read", "vendors:write", "fulfillment:read", "fulfillment:write"]);
    usArea = await mkArea("US", "us-all");
    await mkArea("IR", "ir-all");
    const w = await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    expect(w.statusCode).toBe(200);
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    cheap = await addProduct("roses", 2500, "US");
    const [m] = await db.insert(media).values({ path: "pod/test.jpg", mime: "image/jpeg" } as never).returning();
    mediaId = m!.id;

    // A staff (TOTP) session: claiming needs a user principal.
    expect(await seedBootstrapAdmin(db, "ops@example.com", "correct-horse-battery")).toBe("created");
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

  const IDEM = () => `idem-${++seq}-${Date.now()}`;
  async function claimed(qty = 2) {
    const p = await paidOrder([{ variantId: cheap, qty }]);
    // estimate: 1,000,000 IRR per unit
    await db.update(orderItems).set({ estCostIrrMinor: 1_000_000n }).where(eq(orderItems.orderId, p.order.id));
    expect((await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/claim`, staffCookie)).statusCode).toBe(200);
    return p;
  }
  const mkVendor = (over: Record<string, unknown> = {}) =>
    call("POST", "/v1/admin/vendors", staffCookie, { name: `V${++seq}`, countryCode: "US", contactHandle: "@v", channel: "telegram", ...over });
  const lines = async (orderId: string) => db.select().from(orderItems).where(eq(orderItems.orderId, orderId));

  it("vendor directory CRUD is scoped", async () => {
    const ro = await tokenHeaders(["vendors:read"]);
    const created = await mkVendor({ reliabilityScore: 80 });
    expect(created.statusCode).toBe(200);
    const id = created.json().id as string;
    const patched = await call("PATCH", `/v1/admin/vendors/${id}`, staffCookie, { reliabilityScore: 90, active: false });
    expect(patched.json()).toMatchObject({ reliabilityScore: 90, active: false });
    const list = await call("GET", "/v1/admin/vendors?countryCode=US", ro);
    expect(list.statusCode).toBe(200);
    expect((list.json().vendors as Json[]).some((v) => v.id === id)).toBe(true);
    expect((await call("POST", "/v1/admin/vendors", ro, { name: "x", countryCode: "US" })).statusCode).toBe(403);
  });

  it("suggests vendors, drafts a Persian message, places, and records an attempt", async () => {
    const p = await claimed();
    const good = (await mkVendor({ reliabilityScore: 95 })).json().id as string;
    const bad = (await mkVendor({ reliabilityScore: 10 })).json().id as string;
    const inactive = (await mkVendor({ reliabilityScore: 99, active: false })).json().id as string;
    const sug = (await call("GET", `/v1/fulfillment/deliveries/${p.deliveryId}/suggested-vendors`, staffCookie)).json().suggestions as Json[];
    const ids = sug.map((s) => s.id);
    expect(Object.keys(sug[0]!).sort()).toEqual(["id", "name", "score"]);
    expect(ids.indexOf(good)).toBeLessThan(ids.indexOf(bad));
    expect(ids).not.toContain(inactive);

    const msg = (await call("GET", `/v1/fulfillment/deliveries/${p.deliveryId}/vendor-message`, staffCookie)).json();
    expect(msg.language).toBe("fa");
    expect(msg.text).toMatch(/[\u0600-\u06FF]/);
    expect(msg.expectedCostIrrMinor).toBe(2_000_000);

    const key = IDEM();
    expect((await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/place`, staffCookie, { vendorId: inactive, idempotencyKey: key })).statusCode).toBeGreaterThanOrEqual(400);
    const placed = await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/place`, staffCookie, { vendorId: good, vendorRef: "R-1", idempotencyKey: key });
    expect(placed.statusCode).toBe(200);
    expect(placed.json().deliveryState).toBe("placed_with_vendor");
    const again = await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/place`, staffCookie, { vendorId: good, idempotencyKey: key });
    expect(again.json().replayed).toBe(true);
    const attempts = await db.select().from(fulfillmentAttempts).where(eq(fulfillmentAttempts.deliveryId, p.deliveryId));
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ vendorId: good, vendorRef: "R-1", attemptNo: 1 });
    const listed = (await call("GET", `/v1/fulfillment/deliveries/${p.deliveryId}/attempts`, staffCookie)).json();
    expect(JSON.stringify(listed)).toContain(good);
  });

  async function receipt(p: Awaited<ReturnType<typeof claimed>>, productsIrr: number, feeIrr: number) {
    const vendor = (await mkVendor()).json().id as string;
    expect((await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/place`, staffCookie, { vendorId: vendor, idempotencyKey: IDEM() })).statusCode).toBe(200);
    const items = await lines(p.order.id);
    return call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/receipt`, staffCookie, {
      mediaId,
      lines: items.map((i) => ({ orderItemId: i.id, description: "roses", qty: i.qty, costIrrMinor: productsIrr / items.length })),
      vendorFeeIrrMinor: feeIrr,
      fxIrrPerMajor: 1_000_000,
      idempotencyKey: IDEM(),
    });
  }
  async function cogs(deliveryId: string) {
    const [r] = await db.select().from(receiptCaptures).where(eq(receiptCaptures.deliveryId, deliveryId));
    const [e] = await db.select().from(journalEntries).where(eq(journalEntries.postingKey, `receipt:${r!.id}:cogs`));
    const ls = e ? await db.select().from(journalLines).where(eq(journalLines.entryId, e.id)) : [];
    return { r: r!, e, ls };
  }

  it("receipt capture posts a balanced COGS entry and reconciles the delivery", async () => {
    const p = await claimed();
    const res = await receipt(p, 2_000_000, 100_000); // on estimate
    expect(res.statusCode).toBe(200);
    expect(res.json().deliveryState).toBe("reconciled");
    const { r, e, ls } = await cogs(p.deliveryId);
    expect(e).toBeDefined();
    expect(ls.length).toBeGreaterThanOrEqual(2);
    const dr = ls.reduce((s, l) => s + l.debitMinor, 0n);
    const cr = ls.reduce((s, l) => s + l.creditMinor, 0n);
    expect(dr).toBe(cr);
    expect(dr).toBe(r.cogsProductsMinor + r.cogsFeeMinor);
    expect(r.cogsProductsMinor).toBe(200n); // 2,000,000 IRR at 1,000,000 IRR per USD = $2.00
    expect(r.cogsFeeMinor).toBe(10n);
  });

  it("replaying a receipt does not double-post and an overrun raises an alert", async () => {
    const p = await claimed();
    const res = await receipt(p, 2_400_000, 0); // 20% over the 2,000,000 estimate
    expect(res.statusCode).toBe(200);
    expect(res.json().receipt.overrunBps).toBe(2000);
    const dup = await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/receipt`, staffCookie, {
      mediaId, lines: [{ description: "x", qty: 1, costIrrMinor: 1 }], fxIrrPerMajor: 1_000_000, idempotencyKey: IDEM(),
    });
    expect(dup.statusCode === 200 ? dup.json().replayed : true).toBe(true);
    const { r } = await cogs(p.deliveryId);
    const entries = await db.select().from(journalEntries).where(eq(journalEntries.postingKey, `receipt:${r.id}:cogs`));
    expect(entries).toHaveLength(1);

    await evaluateAlerts(db, { force: true });
    const found = await db.select().from(alerts).where(eq(alerts.dedupKey, `receipt:cost_overrun:${r.id}`));
    expect(found).toHaveLength(1);
    expect(found[0]!.rule).toBe("cost_overrun");

    // within threshold: no alert
    const q = await claimed();
    expect((await receipt(q, 2_050_000, 0)).statusCode).toBe(200); // 2.5%
    await evaluateAlerts(db, { force: true });
    const [rq] = await db.select().from(receiptCaptures).where(eq(receiptCaptures.deliveryId, q.deliveryId));
    expect(await db.select().from(alerts).where(eq(alerts.dedupKey, `receipt:cost_overrun:${rq!.id}`))).toHaveLength(0);
  });

  it("receipt needs the delivery placed and a claim holder", async () => {
    const p = await claimed();
    const early = await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/receipt`, staffCookie, {
      mediaId, lines: [{ description: "x", qty: 1, costIrrMinor: 1 }], fxIrrPerMajor: 1_000_000, idempotencyKey: IDEM(),
    });
    expect(early.statusCode).toBe(409);
  });

  async function place(p: Awaited<ReturnType<typeof claimed>>) {
    const vendor = (await mkVendor()).json().id as string;
    expect((await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/place`, staffCookie, { vendorId: vendor, idempotencyKey: IDEM() })).statusCode).toBe(200);
  }
  const capture = (p: Awaited<ReturnType<typeof claimed>>, body: Record<string, unknown>) =>
    call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/receipt`, staffCookie, { mediaId, fxIrrPerMajor: 1_000_000, idempotencyKey: IDEM(), ...body });
  const oneLine = (cost: number) => [{ description: "roses", qty: 1, costIrrMinor: cost }];

  it("advance_delivery cannot reconcile without a receipt", async () => {
    const p = await claimed();
    await place(p);
    const adv = await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/advance`, staffCookie, { to: "reconciled" });
    expect(adv.statusCode).toBe(409);
    expect(adv.json().code ?? adv.json().error?.code).toBe("receipt_required");
  });

  it("a receipt arriving after out_for_delivery books COGS without changing state", async () => {
    const p = await claimed();
    await place(p);
    expect((await call("POST", `/v1/fulfillment/deliveries/${p.deliveryId}/advance`, staffCookie, { to: "out_for_delivery" })).statusCode).toBe(200);
    const res = await capture(p, { lines: oneLine(2_000_000) });
    expect(res.statusCode).toBe(200);
    expect(res.json().deliveryState).toBe("out_for_delivery");
    const { e } = await cogs(p.deliveryId);
    expect(e).toBeDefined();
  });

  it("rejects an FX rate outside the band and a cost over 5x the sale total", async () => {
    const p = await claimed();
    await place(p);
    expect((await capture(p, { lines: oneLine(2_000_000), fxIrrPerMajor: 5 })).statusCode).toBe(422);
    expect((await capture(p, { lines: oneLine(2_000_000), fxIrrPerMajor: 200_000_000 })).statusCode).toBe(422);
    // sale total is $50.00 (5,000 minor); $250.01 of COGS is over 5x
    expect((await capture(p, { lines: oneLine(25_001_000_000) })).statusCode).toBe(422);
    expect((await capture(p, { lines: oneLine(2_000_000) })).statusCode).toBe(200);
  });

  it("a zero-value receipt is stored and reconciled without a journal entry", async () => {
    const p = await claimed();
    await place(p);
    const res = await capture(p, { lines: oneLine(0), vendorFeeIrrMinor: 0 });
    expect(res.statusCode).toBe(200);
    expect(res.json().deliveryState).toBe("reconciled");
    const { r, e } = await cogs(p.deliveryId);
    expect(r.cogsProductsMinor).toBe(0n);
    expect(e).toBeUndefined();
  });

  it("replay with the same key is replayed, another key conflicts", async () => {
    const p = await claimed();
    await place(p);
    const key = IDEM();
    const first = await capture(p, { lines: oneLine(2_000_000), idempotencyKey: key });
    expect(first.statusCode).toBe(200);
    const again = await capture(p, { lines: oneLine(2_000_000), idempotencyKey: key });
    expect(again.statusCode).toBe(200);
    expect(again.json().replayed).toBe(true);
    expect((await capture(p, { lines: oneLine(2_000_000), idempotencyKey: IDEM() })).statusCode).toBe(409);
    const [r] = await db.select().from(receiptCaptures).where(eq(receiptCaptures.deliveryId, p.deliveryId));
    expect(r!.idempotencyKey).toBe(key);
  });

  it("get_receipt needs vendors:read; huge amounts are rejected by zod; COGS rounds half-even", async () => {
    const p = await claimed();
    await place(p);
    expect((await capture(p, { lines: oneLine(2e15) })).statusCode).toBe(400); // zod validation is a 400 app-wide, never a 500
    expect((await capture(p, { lines: oneLine(2_000_000) })).statusCode).toBe(200);
    const support = await tokenHeaders(["fulfillment:read"]);
    expect((await call("GET", `/v1/fulfillment/deliveries/${p.deliveryId}/receipt`, support)).statusCode).toBe(403);
    const ops = await tokenHeaders(["fulfillment:read", "vendors:read"]);
    expect((await call("GET", `/v1/fulfillment/deliveries/${p.deliveryId}/receipt`, ops)).statusCode).toBe(200);

    // 5,000 IRR at 1,000,000 IRR/USD = 0.5 minor -> 0 (tie to even); 15,000 -> 1.5 -> 2
    const a = await claimed();
    await place(a);
    expect((await capture(a, { lines: oneLine(5_000) })).statusCode).toBe(200);
    expect((await cogs(a.deliveryId)).r.cogsProductsMinor).toBe(0n);
    const b = await claimed();
    await place(b);
    expect((await capture(b, { lines: oneLine(15_000) })).statusCode).toBe(200);
    expect((await cogs(b.deliveryId)).r.cogsProductsMinor).toBe(2n);
  });
});
