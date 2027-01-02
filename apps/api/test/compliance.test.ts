import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, auditLog, createDb, deliveryWindows, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations, orders, policyVersions, sanctionsEntries,
} from "@snapremote/db";
import { createHmac } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails, configureRails, getRails } from "../src/payments/rails.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { assertCheckoutCompliance } from "../src/compliance/service.js";
import { bestMatch, normalizeName, similarity } from "../src/compliance/match.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping compliance tests:", (err as Error).message);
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

describe.skipIf(!available)("compliance", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let dbUrl: string;
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let staffCookie: Record<string, string>;
  let usArea: string;
  let usWindow: string;
  let cheap: string; // 2500
  let cheapSlug: string;
  let seq = 0;
  const RUN = Date.now().toString(36);
  let rails: Rails;
  let fake: FakeRail;

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  async function signIn(email: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${encodeURIComponent(email)}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    return { cookie: cookiesOf(ok) };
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
  async function buyerWithCart(lines: { variantId: string; qty: number }[], country: "US" | "IR" = "US", recipientName = "Maryam Rezaei") {
    const { cookie } = await signIn(`buyer${++seq}@example.com`);
    const h = { cookie };
    const rid = (await call("POST", "/v1/recipients", h, { name: recipientName, countryCode: country, phone: ({ IR: "09123456789", SE: "+46701234567" } as Record<string, string>)[country] ?? "+12025550123" })).json().id as string;
    const addr = country === "US" ? { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } : { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" };
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: country, fields: addr, ...(country === "IR" ? { lat: 35.7, lng: 51.4, pinAccuracyM: 15 } : {}) });
    expect(a.statusCode).toBe(200);
    const added = await call("POST", "/v1/cart/deliveries", h, {
      recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), ...(country === "US" ? { windowId: usWindow } : {}), giftMessage: "Happy birthday",
    });
    return { h, rid, addrId: a.json().id as string, addedRes: added, cartDeliveryId: (added.json().deliveries?.[0]?.id ?? "") as string, lines, country };
  }
  async function fill(h: Record<string, string>, cartDeliveryId: string, lines: { variantId: string; qty: number }[]) {
    for (const l of lines) {
      const r = await call("POST", `/v1/cart/deliveries/${cartDeliveryId}/items`, h, l);
      expect(r.statusCode).toBe(200);
    }
  }
  async function placeOrder(lines: { variantId: string; qty: number }[], recipientName?: string) {
    const b = await buyerWithCart(lines, "US", recipientName);
    expect(b.addedRes.statusCode).toBe(200);
    await fill(b.h, b.cartDeliveryId, lines);
    const q = await call("POST", "/v1/checkout/quote", b.h, {});
    expect(q.statusCode).toBe(200);
    const quote = q.json() as Json;
    const key = `idem-key-${++seq}-${Date.now()}`;
    const o = await call("POST", "/v1/orders", b.h, { quoteId: quote.quoteId, idempotencyKey: key });
    return { ...b, quote, key, res: o };
  }
  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      // A fresh database per run, so the suite can be re-run against the same server.
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database cmp_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/cmp_${RUN}`;
      url = u.toString();
    }
    dbUrl = url;
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    fake = new FakeRail({ webhookSecret: "fake-secret" });
    rails = new Rails([fake], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    opsAdmin = await tokenHeaders(["areas:read", "areas:write", "countries:read", "countries:write"]);
    usArea = await mkArea("US", `us-all-${RUN}`);
    await mkArea("IR", `ir-all-${RUN}`);
    const w = await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    expect(w.statusCode).toBe(200);
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    cheapSlug = `roses-${RUN}`;
    cheap = await addProduct(cheapSlug, 2500, "US");

    // A staff (TOTP) session: claiming needs a user principal.
    expect(await seedBootstrapAdmin(db, `ops-${RUN}@example.com`, "correct-horse-battery")).toBe("created");
    const first = await call("POST", "/v1/auth/sign-in/email", {}, { email: `ops-${RUN}@example.com`, password: "correct-horse-battery" });
    const c1 = cookiesOf(first);
    const enable = await call("POST", "/v1/auth/two-factor/enable", { cookie: c1 }, { password: "correct-horse-battery" });
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    expect((await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: c1 }, { code: totp(secret) })).statusCode).toBe(200);
    const second = await call("POST", "/v1/auth/sign-in/email", {}, { email: `ops-${RUN}@example.com`, password: "correct-horse-battery" });
    const done = await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: cookiesOf(second) }, { code: totp(secret) });
    expect(done.statusCode).toBe(200);
    staffCookie = { cookie: cookiesOf(done) };
    // Fixture buyers do not accept policies; the policy tests turn enforcement on explicitly.
    expect((await setSettings({})).statusCode).toBe(200);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`drop database if exists cmp_${RUN} with (force)`);
      await admin.end();
    }
  });

  const idem = () => `cmp-key-${++seq}-${Date.now()}`;
  const lines = () => [{ variantId: cheap, qty: 1 }];
  const setSettings = (body: Json) => call("PUT", "/v1/admin/compliance/settings", staffCookie, { requireAttestation: false, requiredPolicyKinds: [], perOrderMinor: {}, periodDays: 30, perBuyerPeriodMinor: {}, perRecipientPeriodMinor: {}, reason: "test", ...body });
  const resetSettings = () => setSettings({});

  it("normalises and matches names", () => {
    expect(normalizeName("Testov, Sanctioned")).toBe(normalizeName("SANCTIONED  testov"));
    expect(normalizeName("Kaveh Téstzadeh")).toBe("kaveh testzadeh");
    expect(similarity("abc", "abc")).toBe(100);
    const entries = [{ id: "1", name: "Sanctioned Testov", normalized: normalizeName("Sanctioned Testov"), listName: "L" }];
    expect(bestMatch("Sanctioned Testov", entries)?.score).toBe(100);
    expect(bestMatch("Sanctioned Testow", entries)).not.toBeNull();
    expect(bestMatch("Maryam Rezaei", entries)).toBeNull();
  });

  it("holds an order whose recipient is on the list, blocks payment, and releases it when cleared", async () => {
    const p = await placeOrder(lines(), "Sanctioned Testov");
    expect(p.res.statusCode).toBe(409);
    expect(p.res.json().code ?? p.res.json().error?.code).toBe("order_on_hold");
    const hits = (await call("GET", "/v1/admin/compliance/screening?status=open", staffCookie)).json().hits as Json[];
    const hit = hits.find((h) => h.subjectName === "Sanctioned Testov")!;
    expect(hit).toBeTruthy();
    expect(hit.subjectType).toBe("recipient");
    const [held] = await db.select().from(orders).where(eq(orders.id, hit.orderId));
    expect(held!.complianceHold).toBe(true);
    // Staff without the review scope cannot resolve.
    const noScope = await tokenHeaders(["compliance:read"]);
    expect((await call("POST", `/v1/admin/compliance/screening/${hit.id}/resolve`, noScope, { decision: "cleared", note: "false positive", idempotencyKey: idem() })).statusCode).toBe(403);
    const rkey = idem();
    const res = await call("POST", `/v1/admin/compliance/screening/${hit.id}/resolve`, staffCookie, { decision: "cleared", note: "Different person, DOB checked", idempotencyKey: rkey });
    expect(res.statusCode).toBe(200);
    expect(res.json().orderOnHold).toBe(false);
    // Same Idempotency-Key: the same result, not a 409.
    const again = await call("POST", `/v1/admin/compliance/screening/${hit.id}/resolve`, staffCookie, { decision: "cleared", note: "Different person, DOB checked", idempotencyKey: rkey });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(res.json());
    const [released] = await db.select().from(orders).where(eq(orders.id, hit.orderId));
    expect(released!.complianceHold).toBe(false);
    expect((await call("POST", `/v1/admin/compliance/screening/${hit.id}/resolve`, staffCookie, { decision: "confirmed", note: "again", idempotencyKey: idem() })).statusCode).toBe(409);
    // The same idempotency key now succeeds and starts payment.
    const replay = await call("POST", "/v1/orders", p.h, { quoteId: p.quote.quoteId, idempotencyKey: p.key });
    expect(replay.statusCode).toBe(200);
    const acts = (await db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(acts).toEqual(expect.arrayContaining(["compliance.screening_hit", "compliance.order_hold", "compliance.screening_resolve"]));
  });

  it("a confirmed match keeps the order on hold", async () => {
    const p = await placeOrder(lines(), "Fake Listed Person");
    expect(p.res.statusCode).toBe(409);
    const hits = (await call("GET", "/v1/admin/compliance/screening?status=open", staffCookie)).json().hits as Json[];
    const hit = hits.find((h) => h.subjectName === "Fake Listed Person")!;
    const res = await call("POST", `/v1/admin/compliance/screening/${hit.id}/resolve`, staffCookie, { decision: "confirmed", note: "True match", idempotencyKey: idem() });
    expect(res.json().orderOnHold).toBe(true);
    expect((await call("POST", "/v1/orders", p.h, { quoteId: p.quote.quoteId, idempotencyKey: p.key })).statusCode).toBe(409);
  });

  it("imports a list (admin only) and screens against it", async () => {
    const body = { listName: `IMPORT-${RUN}`, replace: true, entries: [{ name: "Zzyzx Qwertyuiop", aliases: ["Zz Qwertyuiop"] }], idempotencyKey: idem() };
    const lowly = await tokenHeaders(["compliance:read"]);
    expect((await call("POST", "/v1/admin/compliance/sanctions/import", lowly, body)).statusCode).toBe(403);
    const ok = await call("POST", "/v1/admin/compliance/sanctions/import", staffCookie, body);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().imported).toBe(2);
    const lists = (await call("GET", "/v1/admin/compliance/sanctions", staffCookie)).json().lists as Json[];
    expect(lists.find((l) => l.listName === `IMPORT-${RUN}`)!.active).toBe(2);
    const p = await placeOrder(lines(), "Zzyzx Qwertyuiop");
    expect(p.res.statusCode).toBe(409);
    // Replacing the list deactivates the old entries.
    const re = await call("POST", "/v1/admin/compliance/sanctions/import", staffCookie, { ...body, entries: [{ name: "Someone Else Entirely" }], idempotencyKey: idem() });
    expect(re.json().deactivated).toBe(2);
    expect((await placeOrder(lines(), "Zzyzx Qwertyuiop")).res.statusCode).toBe(200);
  });

  it("clean names pass and the seeded list leaves normal orders alone", async () => {
    const p = await placeOrder(lines());
    expect(p.res.statusCode).toBe(200);
  });

  it("enforces the per-order and per-period limits", async () => {
    expect((await setSettings({ perOrderMinor: { EUR: 2000 } })).statusCode).toBe(200);
    const b = await buyerWithCart(lines());
    await fill(b.h, b.cartDeliveryId, lines());
    const q = await call("POST", "/v1/checkout/quote", b.h, {});
    expect(q.statusCode).toBe(422);
    expect(q.json().code ?? q.json().error?.code).toBe("order_limit_exceeded");
    expect(q.json().details).toMatchObject({ limitMinor: "2000", currency: "EUR" });
    // Per buyer per period: the first order fits, the second does not.
    await resetSettings();
    const first = await buyerWithCart(lines());
    await fill(first.h, first.cartDeliveryId, lines());
    const q1 = (await call("POST", "/v1/checkout/quote", first.h, {})).json();
    expect((await call("POST", "/v1/orders", first.h, { quoteId: q1.quoteId, idempotencyKey: idem() })).statusCode).toBe(200);
    await setSettings({ perBuyerPeriodMinor: { EUR: q1.totalMinor + Math.floor(q1.totalMinor / 2) } });
    const add2 = await call("POST", "/v1/cart/deliveries", first.h, { recipientId: first.rid, addressId: first.addrId, deliveryDate: futureDate(), windowId: usWindow });
    expect(add2.statusCode).toBe(200);
    await fill(first.h, add2.json().deliveries[0].id, lines());
    const q2 = await call("POST", "/v1/checkout/quote", first.h, {});
    expect(q2.statusCode).toBe(422);
    expect(q2.json().code ?? q2.json().error?.code).toBe("period_limit_exceeded");
    await resetSettings();
  });

  it("fails closed when caps exist only for another currency (EUR order with USD-only caps)", async () => {
    const body = { currency: "EUR", totalMinor: 100, deliveries: [] } as unknown as Parameters<typeof assertCheckoutCompliance>[2];
    try {
      expect((await setSettings({ perOrderMinor: { USD: 2000 } })).statusCode).toBe(200);
      await expect(assertCheckoutCompliance(db as never, "00000000-0000-0000-0000-000000000001", body, new Map())).rejects.toMatchObject({ status: 422, code: "limit_unconfigured" });
      // A configured EUR cap (set by the owner) lets it through; no caps at all means uncapped as before.
      expect((await setSettings({ perOrderMinor: { USD: 2000, EUR: 2000 } })).statusCode).toBe(200);
      await expect(assertCheckoutCompliance(db as never, "00000000-0000-0000-0000-000000000001", body, new Map())).resolves.toBeUndefined();
      await resetSettings();
      await expect(assertCheckoutCompliance(db as never, "00000000-0000-0000-0000-000000000001", body, new Map())).resolves.toBeUndefined();
    } finally {
      await resetSettings();
    }
  });

  it("blocks restricted products at checkout", async () => {
    const v = await addProduct(`restricted-${RUN}`, 1000, "US");
    const [pv] = await db.select({ pid: productVariants.productId }).from(productVariants).where(eq(productVariants.id, v));
    const res = await call("PUT", `/v1/admin/products/${pv!.pid}/restricted`, staffCookie, { restricted: true, reason: "Age-restricted" });
    expect(res.statusCode).toBe(200);
    const b = await buyerWithCart([{ variantId: v, qty: 1 }]);
    await fill(b.h, b.cartDeliveryId, [{ variantId: v, qty: 1 }]);
    const q = await call("POST", "/v1/checkout/quote", b.h, {});
    expect(q.statusCode).toBe(422);
    expect(q.json().code ?? q.json().error?.code).toBe("restricted_item");
    expect((await call("PUT", `/v1/admin/products/${pv!.pid}/restricted`, staffCookie, { restricted: false, reason: "Cleared" })).statusCode).toBe(200);
    expect((await call("POST", "/v1/checkout/quote", b.h, {})).statusCode).toBe(200);
    const acts = (await db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(acts).toContain("compliance.product_restricted");
  });

  /** Quotes (must always succeed: acceptance never blocks the quote), then tries to create the order. */
  async function quoteThenOrder(h: Record<string, string>) {
    const q = await call("POST", "/v1/checkout/quote", h, {});
    expect(q.statusCode).toBe(200);
    return call("POST", "/v1/orders", h, { quoteId: q.json().quoteId, idempotencyKey: idem() });
  }
  const codeOf = (r: { json: () => Json }) => (r.json().code ?? r.json().error?.code) as string;

  it("requires the attestation when the setting is on, and records acceptances", async () => {
    const pol = (await call("GET", "/v1/policies", {})).json().policies as Json[];
    expect(pol.map((p) => p.kind).sort()).toEqual(["attestation", "privacy", "refunds", "terms"]);
    await setSettings({ requireAttestation: true });
    const b = await buyerWithCart(lines());
    await fill(b.h, b.cartDeliveryId, lines());
    const o0 = await quoteThenOrder(b.h);
    expect(o0.statusCode).toBe(422);
    expect(codeOf(o0)).toBe("attestation_required");
    expect((await call("GET", "/v1/policies/mine", b.h)).json().outstanding).toContain("attestation");
    expect((await call("POST", "/v1/policies/accept", b.h, { kinds: ["attestation"], versions: { attestation: "bogus" } })).statusCode).toBe(409);
    // The attestation version is required: a buyer never accepts text they were not shown.
    expect((await call("POST", "/v1/policies/accept", b.h, { kinds: ["attestation"] })).statusCode).toBe(400);
    const attV = pol.find((p) => p.kind === "attestation")!.version as string;
    const acc = await call("POST", "/v1/policies/accept", b.h, { kinds: ["attestation", "terms"], versions: { attestation: attV } });
    expect(acc.statusCode).toBe(200);
    expect(acc.json().accepted.length).toBe(2);
    expect((await call("POST", "/v1/policies/accept", b.h, { kinds: ["attestation"], versions: { attestation: attV } })).statusCode).toBe(200);
    expect((await quoteThenOrder(b.h)).statusCode).toBe(200);
    await resetSettings();
    // A new version needs a fresh acceptance.
    const pub = await call("POST", "/v1/admin/policies", staffCookie, { kind: "terms", version: `v-${RUN}`, summary: "New terms", idempotencyKey: idem() });
    expect(pub.statusCode).toBe(200);
    expect((await call("GET", "/v1/policies/mine", b.h)).json().outstanding).toContain("terms");
  });

  it("requires acceptance of every required policy kind, names the missing ones, and derives the attestation from requireAttestation", async () => {
    const pol = (await call("GET", "/v1/policies", {})).json().policies as Json[];
    const ver = Object.fromEntries(pol.map((p) => [p.kind as string, p.version as string]));
    const kinds = ["terms", "privacy", "refunds"];
    expect((await setSettings({ requiredPolicyKinds: kinds })).statusCode).toBe(200);
    // A PUT without the field keeps the stored value.
    expect((await call("PUT", "/v1/admin/compliance/settings", staffCookie, { requireAttestation: false, perOrderMinor: {}, periodDays: 30, perBuyerPeriodMinor: {}, perRecipientPeriodMinor: {}, reason: "keep it" })).statusCode).toBe(200);
    expect((await call("GET", "/v1/admin/compliance/settings", staffCookie)).json().requiredPolicyKinds).toEqual(kinds);
    const b = await buyerWithCart(lines());
    await fill(b.h, b.cartDeliveryId, lines());
    // A fresh buyer can still get a quote; the order is what needs the acceptance.
    expect((await call("POST", "/v1/checkout/quote", b.h, {})).statusCode).toBe(200);
    const q = await quoteThenOrder(b.h);
    expect(q.statusCode).toBe(422);
    expect(codeOf(q)).toBe("policies_required");
    expect(JSON.stringify(q.json())).toContain("terms");
    // Kinds that gate checkout must be pinned to a version.
    expect((await call("POST", "/v1/policies/accept", b.h, { kinds: ["terms"] })).statusCode).toBe(400);
    const accept = (h: Record<string, string>) => call("POST", "/v1/policies/accept", h, { kinds, versions: ver });
    expect((await accept(b.h)).statusCode).toBe(200);
    expect((await call("POST", "/v1/checkout/quote", b.h, {})).statusCode).toBe(200);
    // Publishing a new version of an accepted kind blocks checkout again.
    const nv = `v-block-${RUN}`;
    expect((await call("POST", "/v1/admin/policies", staffCookie, { kind: "refunds", version: nv, summary: "Changed refunds", idempotencyKey: idem() })).statusCode).toBe(200);
    const again = await quoteThenOrder(b.h);
    expect(again.statusCode).toBe(422);
    expect(codeOf(again)).toBe("policies_required");
    expect((await call("POST", "/v1/policies/accept", b.h, { kinds: ["refunds"], versions: { refunds: nv } })).statusCode).toBe(200);
    expect((await quoteThenOrder(b.h)).statusCode).toBe(200);
    // The attestation is required iff requireAttestation is on.
    const b2 = await buyerWithCart(lines());
    await fill(b2.h, b2.cartDeliveryId, lines());
    await setSettings({ requiredPolicyKinds: [], requireAttestation: true });
    expect(codeOf(await quoteThenOrder(b2.h))).toBe("attestation_required");
    await setSettings({ requiredPolicyKinds: [], requireAttestation: false });
    expect((await quoteThenOrder(b2.h)).statusCode).toBe(200);
    await resetSettings();
  });

  it("lists held orders for compliance:read tokens", async () => {
    const o = await placeOrder(lines(), "Held Person");
    const oid = (o.res.json().order?.id ?? o.res.json().id) as string;
    await db.update(orders).set({ complianceHold: true }).where(eq(orders.id, oid));
    const ops = await tokenHeaders(["compliance:read"]);
    const r = await call("GET", "/v1/admin/compliance/held-orders", ops);
    expect(r.statusCode).toBe(200);
    const row = (r.json().orders as Json[]).find((x) => x.orderId === oid)!;
    expect(row).toMatchObject({ openHitCount: 0 });
    expect(row.orderRef).toBeTruthy();
    expect(row.state).toBeTruthy();
    expect(row.buyerEmail).toBeTruthy();
    expect((await call("GET", "/v1/admin/compliance/held-orders", await tokenHeaders(["orders:read"]))).statusCode).toBe(403);
    await db.update(orders).set({ complianceHold: false }).where(eq(orders.id, oid));
  });

  it("only the payments:admin scope flips live mode, with the checklist, audited", async () => {
    const ops = await tokenHeaders(["payments:read"]);
    const all = { counselOpinion: true, processorAccount: true, trademarkCheck: true, fulfillerTerms: true };
    expect((await call("GET", "/v1/admin/payments/live-mode", ops)).json().liveMode).toBe(false);
    expect((await call("PUT", "/v1/admin/payments/live-mode", ops, { liveMode: true, checklist: all, reason: "go" })).statusCode).toBe(403);
    // Tokens can never hold the scope.
    expect((await call("PUT", "/v1/admin/payments/live-mode", staffCookie, { liveMode: true, checklist: { ...all, trademarkCheck: false }, reason: "go live" })).statusCode).toBe(409);
    const on = await call("PUT", "/v1/admin/payments/live-mode", staffCookie, { liveMode: true, checklist: all, reason: "Launch approved" });
    expect(on.statusCode).toBe(200);
    expect(on.json().liveMode).toBe(true);
    const [a] = await db.select().from(auditLog).where(eq(auditLog.action, "payments.live_mode")).orderBy(desc(auditLog.createdAt)).limit(1);
    expect((a!.after as Json).liveMode).toBe(true);
    expect((a!.before as Json).liveMode).toBe(false);
    expect((await call("PUT", "/v1/admin/payments/live-mode", staffCookie, { liveMode: false, reason: "Rollback" })).json().liveMode).toBe(false);
  });

  it("refuses a live rail while the gate is closed and allows it once open", async () => {
    const prevRails = getRails();
    const liveFake = Object.assign(new FakeRail({ webhookSecret: "fake-secret" }), { live: true });
    const app2 = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails: new Rails([liveFake], "fake") });
    try {
      const b = await buyerWithCart(lines());
      await fill(b.h, b.cartDeliveryId, lines());
      const quote = (await call("POST", "/v1/checkout/quote", b.h, {})).json();
      const key = idem();
      const res = await app2.inject({ method: "POST", url: "/v1/orders", headers: { origin: BASE, ...b.h }, payload: { quoteId: quote.quoteId, idempotencyKey: key } });
      expect(res.statusCode).toBe(409);
      expect(res.json().code ?? res.json().error?.code).toBe("live_mode_closed");
      const all = { counselOpinion: true, processorAccount: true, trademarkCheck: true, fulfillerTerms: true };
      expect((await call("PUT", "/v1/admin/payments/live-mode", staffCookie, { liveMode: true, checklist: all, reason: "Launch approved" })).statusCode).toBe(200);
      const ok = await app2.inject({ method: "POST", url: "/v1/orders", headers: { origin: BASE, ...b.h }, payload: { quoteId: quote.quoteId, idempotencyKey: key } });
      expect(ok.statusCode).toBe(200);
      await call("PUT", "/v1/admin/payments/live-mode", staffCookie, { liveMode: false, reason: "Rollback" });
    } finally {
      await app2.close();
      configureRails(prevRails);
    }
  });

  it("a held order cannot be paid from the wallet either", async () => {
    const p = await placeOrder(lines(), "Sanctioned Testov");
    expect(p.res.statusCode).toBe(409);
    const [held] = await db.select().from(orders).where(eq(orders.complianceHold, true)).orderBy(desc(orders.createdAt)).limit(1);
    const pay = await call("POST", `/v1/orders/${held!.id}/pay-with-wallet`, p.h, { idempotencyKey: idem() });
    expect(pay.statusCode).toBe(409);
    expect(pay.json().code ?? pay.json().error?.code).toBe("order_on_hold");
  });

  it("drafts left by a failed payment still count toward the period limit", async () => {
    fake.failNext("createIntent");
    const first = await placeOrder(lines());
    expect(first.res.statusCode).not.toBe(200);
    await setSettings({ perBuyerPeriodMinor: { EUR: first.quote.totalMinor + Math.floor(first.quote.totalMinor / 2) } });
    try {
      const add2 = await call("POST", "/v1/cart/deliveries", first.h, { recipientId: first.rid, addressId: first.addrId, deliveryDate: futureDate(), windowId: usWindow });
      expect(add2.statusCode).toBe(200);
      await fill(first.h, add2.json().deliveries[0].id, lines());
      const q2 = await call("POST", "/v1/checkout/quote", first.h, {});
      expect(q2.statusCode).toBe(422);
      expect(q2.json().code ?? q2.json().error?.code).toBe("period_limit_exceeded");
    } finally {
      await resetSettings();
    }
  });

  it("an old unpaid awaiting_payment order still counts toward the period limit", async () => {
    fake.failNext("createIntent");
    const first = await placeOrder(lines());
    expect(first.res.statusCode).not.toBe(200);
    const [mine] = await db.select({ id: orders.id }).from(orders).orderBy(desc(orders.createdAt)).limit(1);
    await db.execute(sql`update orders set state = 'awaiting_payment', created_at = now() - interval '2 days' where id = ${mine!.id}`);
    await setSettings({ perBuyerPeriodMinor: { EUR: first.quote.totalMinor + Math.floor(first.quote.totalMinor / 2) } });
    try {
      const add2 = await call("POST", "/v1/cart/deliveries", first.h, { recipientId: first.rid, addressId: first.addrId, deliveryDate: futureDate(), windowId: usWindow });
      await fill(first.h, add2.json().deliveries[0].id, lines());
      const q2 = await call("POST", "/v1/checkout/quote", first.h, {});
      expect(q2.statusCode).toBe(422);
      expect(q2.json().code ?? q2.json().error?.code).toBe("period_limit_exceeded");
    } finally {
      await resetSettings();
    }
  });

  it("a recipient's period check waits on that recipient's advisory lock", async () => {
    const b = await buyerWithCart(lines());
    await fill(b.h, b.cartDeliveryId, lines());
    await setSettings({ perRecipientPeriodMinor: { EUR: 100_000_000 } });
    const holder = new pg.Client({ connectionString: dbUrl });
    await holder.connect();
    try {
      await holder.query("begin");
      await holder.query("select pg_advisory_xact_lock(hashtext($1))", [`cmp-rcpt:${b.rid}`]);
      let done = false;
      const pending = call("POST", "/v1/checkout/quote", b.h, {}).then((r) => { done = true; return r; });
      await new Promise((r) => setTimeout(r, 700));
      expect(done).toBe(false);
      await holder.query("commit");
      expect((await pending).statusCode).toBe(200);
    } finally {
      await holder.end();
      await resetSettings();
    }
  });

  it("a one-letter-skeleton name still reaches the matcher (no trigram needed)", async () => {
    const list = `SHORT-${RUN}`;
    const imp = await call("POST", "/v1/admin/compliance/sanctions/import", staffCookie, { listName: list, entries: [{ name: "Li Wu" }], idempotencyKey: idem() });
    expect(imp.statusCode).toBe(200);
    try {
      const p = await placeOrder(lines(), "Wu Li");
      expect(p.res.statusCode).toBe(409);
      expect(p.res.json().code ?? p.res.json().error?.code).toBe("order_on_hold");
    } finally {
      await db.update(sanctionsEntries).set({ active: false }).where(eq(sanctionsEntries.listName, list));
    }
  });

  it("fails closed when the attestation is required but none is published", async () => {
    const saved = await db.select().from(policyVersions).where(eq(policyVersions.kind, "attestation"));
    await db.delete(policyVersions).where(eq(policyVersions.kind, "attestation"));
    try {
      await setSettings({ requireAttestation: true });
      const b = await buyerWithCart(lines());
      await fill(b.h, b.cartDeliveryId, lines());
      const q = await quoteThenOrder(b.h);
      expect(q.statusCode).toBe(422);
      expect(codeOf(q)).toBe("attestation_required");
    } finally {
      for (const r of saved) await db.insert(policyVersions).values(r);
      await resetSettings();
    }
  });

  it("matches a Persian-script recipient against the seeded Latin entry, and import defaults to keeping the list", async () => {
    const p = await placeOrder(lines(), "\u06a9\u0627\u0648\u0647 \u062a\u0633\u062a\u0632\u0627\u062f\u0647");
    expect(p.res.statusCode).toBe(409);
    const name = `KEEP-${RUN}`;
    const one = { listName: name, entries: [{ name: "Aaaa Bbbbbb" }], idempotencyKey: idem() };
    expect((await call("POST", "/v1/admin/compliance/sanctions/import", staffCookie, one)).statusCode).toBe(200);
    const two = await call("POST", "/v1/admin/compliance/sanctions/import", staffCookie, { ...one, entries: [{ name: "Cccc Dddddd" }], idempotencyKey: idem() });
    expect(two.json().deactivated).toBe(0);
    const lists = (await call("GET", "/v1/admin/compliance/sanctions", staffCookie)).json().lists as Json[];
    expect(lists.find((l) => l.listName === name)!.active).toBe(2);
  });

  it("the ops role cannot review screening hits (admin only)", async () => {
    const { ROLE_PERMISSIONS } = await import("@snapremote/schemas");
    expect(ROLE_PERMISSIONS.ops).not.toContain("compliance:review");
    expect(ROLE_PERMISSIONS.admin).toContain("compliance:review");
  });

  it("buyer-initiated captures hit the live gate (orders and top-ups)", async () => {
    // buildApp installs its rails globally: place everything on the sandbox rail first, then swap in a live rail.
    const prev = getRails();
    const p = await placeOrder(lines());
    expect(p.res.statusCode, p.res.body).toBe(200);
    const oid = p.res.json().order.id as string;
    const t = await call("POST", "/v1/wallet/topups", p.h, { amountMinor: 1000, currency: "EUR", idempotencyKey: idem() });
    expect(t.statusCode).toBe(200);
    const liveFake = Object.assign(new FakeRail({ webhookSecret: "fake-secret" }), { live: true });
    const app2 = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails: new Rails([liveFake], "fake") });
    try {
      const cap = await app2.inject({ method: "POST", url: `/v1/orders/${oid}/capture`, headers: { origin: BASE, ...p.h }, payload: {} });
      expect(cap.statusCode).toBe(409);
      expect(cap.json().code ?? cap.json().error?.code).toBe("live_mode_closed");
      const tc = await app2.inject({ method: "POST", url: `/v1/wallet/topups/${t.json().topup.id}/capture`, headers: { origin: BASE, ...p.h }, payload: {} });
      expect(tc.statusCode).toBe(409);
      expect(tc.json().code ?? tc.json().error?.code).toBe("live_mode_closed");
    } finally {
      await app2.close();
      configureRails(prev);
    }
    expect((await call("POST", `/v1/orders/${oid}/capture`, p.h, {})).statusCode).toBe(200);
  });
});
