import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, createDb, deliveryWindows, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations,
} from "@snapremote/db";
import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";

process.env.CARE_EVIDENCE_HOSTS = "api.example.test";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { careRefundCapMinor } from "../src/routes/care.js";
import { RailError } from "../src/payments/rail.js";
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
  console.warn("Docker/Postgres unavailable, skipping proposals tests:", (err as Error).message);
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

describe.skipIf(!available)("proposals, masking, reports", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let staffCookie: Record<string, string>;
  let usArea: string;
  let usWindow: string;
  let cheap: string; // 2500
  let seq = 0;
  const RUN = Date.now().toString(36);
  let rails: Rails;
  let fake: FakeRail;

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
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      // A fresh database per run, so the suite can be re-run against the same server.
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database prop_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/prop_${RUN}`;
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
    usArea = await mkArea("US", `us-all-${RUN}`);
    await mkArea("IR", `ir-all-${RUN}`);
    const w = await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    expect(w.statusCode).toBe(200);
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    cheap = await addProduct(`roses-${RUN}`, 2500, "US");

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
  }, 180_000);

  /** A staff user with the given roles, signed in with password + TOTP (created by the admin). */
  async function staffSession(email: string, roles: string[]) {
    const pw = "correct-horse-battery";
    expect((await call("POST", "/v1/admin/staff", staffCookie, { email, roles, password: pw })).statusCode).toBe(200);
    const c1 = cookiesOf(await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw }));
    const enable = await call("POST", "/v1/auth/two-factor/enable", { cookie: c1 }, { password: pw });
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    expect((await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: c1 }, { code: totp(secret) })).statusCode).toBe(200);
    const second = await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw });
    const done = await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: cookiesOf(second) }, { code: totp(secret) });
    expect(done.statusCode).toBe(200);
    return { cookie: cookiesOf(done) };
  }

  afterAll(async () => {
    await app?.close();
    await close?.();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`drop database if exists prop_${RUN} with (force)`);
      await admin.end();
    }
  });

  const idem = () => `prop-key-${++seq}-${Date.now()}`;
  const today = () => new Date().toISOString().slice(0, 10);
  const propose = (h: Record<string, string>, p: Json, key = idem()) => call("POST", "/v1/ops/proposals", h, { kind: "refund", reason: "Wilted roses", ...p, idempotencyKey: key });
  const refundRows = async (orderId: string) => (await db.execute(sql`select id, state, amount_minor from refunds where order_id = ${orderId}`)).rows as Json[];

  it("masks recipient and buyer PII without customers:read; full with it; add_note is audited and idempotent", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const masked = await tokenHeaders(["orders:read", "orders:write"]);
    const m = await call("GET", `/v1/ops/orders/${p.order.id}`, masked);
    expect(m.statusCode).toBe(200);
    expect(m.json().contact.masked).toBe(true);
    expect(m.json().contact.buyer.email).toMatch(/\*/);
    expect(m.json().contact.deliveries[0].street).toBeNull();
    expect(JSON.stringify(m.json().contact)).not.toContain("Maryam Rezaei");
    expect(JSON.stringify(m.json())).not.toContain("Maryam Rezaei");
    expect(JSON.stringify(m.json())).not.toContain("Happy birthday");
    const full = await tokenHeaders(["orders:read", "customers:read"]);
    const f = await call("GET", `/v1/ops/orders/${p.order.id}`, full);
    expect(f.json().contact.masked).toBe(false);
    expect(f.json().contact.deliveries[0].recipientName).toBe("Maryam Rezaei");
    expect(f.json().deliveries[0].recipientName).toBe("Maryam Rezaei");
    expect(f.json().deliveries[0].giftMessage).toBe("Happy birthday");
    expect(f.json().contact.buyer.email).not.toMatch(/\*/);
    // notes
    const key = idem();
    const n1 = await call("POST", `/v1/ops/orders/${p.order.id}/notes`, masked, { body: "Call before delivery", idempotencyKey: key });
    expect(n1.statusCode).toBe(200);
    const n2 = await call("POST", `/v1/ops/orders/${p.order.id}/notes`, masked, { body: "Call before delivery", idempotencyKey: key });
    expect(n2.json().id).toBe(n1.json().id);
    expect((await call("POST", `/v1/ops/orders/${p.order.id}/notes`, masked, { body: "different", idempotencyKey: key })).statusCode).toBe(409);
    expect((await call("GET", `/v1/ops/orders/${p.order.id}`, masked)).json().notes).toHaveLength(1);
    expect((await call("POST", `/v1/ops/orders/${p.order.id}/notes`, full, { body: "nope nope", idempotencyKey: idem() })).statusCode).toBe(403);
    const [a] = (await db.execute(sql`select count(*)::int as n from audit_log where action = 'order.note' and entity_id = ${p.order.id}`)).rows as { n: number }[];
    expect(a!.n).toBeGreaterThanOrEqual(1);
  });

  it("orders list filters: state, delivery date, buyer, issue flag", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const h = await tokenHeaders(["orders:read"]);
    const ids = async (q: string) => ((await call("GET", `/v1/ops/orders?${q}`, h)).json().orders as Json[]).map((o) => o.id);
    expect(await ids(`state=paid&deliveryFrom=${futureDate()}&deliveryTo=${futureDate()}`)).toContain(p.order.id);
    expect(await ids(`deliveryFrom=${futureDate(30)}`)).not.toContain(p.order.id);
    expect(await ids(`state=cancelled`)).not.toContain(p.order.id);
    expect(await ids(`serviceAreaId=${usArea}`)).toContain(p.order.id);
    expect(await ids(`issue=none`)).toContain(p.order.id);
    expect(await ids(`issue=open`)).not.toContain(p.order.id);
    const rep = await call("POST", "/v1/care/issues", p.h, { orderId: p.order.id, category: "other", message: "hello there", idempotencyKey: idem() });
    expect(rep.statusCode).toBe(200);
    expect(await ids(`issue=open`)).toContain(p.order.id);
    expect((await call("GET", `/v1/ops/orders?buyer=nobody`, h)).statusCode).toBe(403);
    const hc = await tokenHeaders(["orders:read", "customers:read"]);
    expect(((await call("GET", `/v1/ops/orders?buyer=nobody-matches-zzz`, hc)).json().orders as Json[])).toHaveLength(0);
  });

  it("proposal flow: token proposes, cannot approve; human approves once; replays are idempotent; caps hold", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]);
    const agent = await tokenHeaders(["orders:read", "orders:write"]);
    expect((await propose(agent, { orderId: p.order.id, amountMinor: 100, kind: "bogus" })).statusCode).toBe(400);
    const key = idem();
    const r1 = await propose(agent, { orderId: p.order.id, amountMinor: 2500 }, key);
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toMatchObject({ status: "pending", kind: "refund", payload: { amountMinor: 2500, currency: "EUR" } });
    expect((await propose(agent, { orderId: p.order.id, amountMinor: 2500 }, key)).json().id).toBe(r1.json().id);
    expect((await propose(agent, { orderId: p.order.id, amountMinor: 999 }, key)).statusCode).toBe(409);
    expect(await refundRows(p.order.id)).toHaveLength(0); // proposing never moves money
    const id = r1.json().id as string;
    const listed = await call("GET", "/v1/ops/proposals?status=pending", agent);
    expect(listed.json().proposals.map((x: Json) => x.id)).toContain(id);
    // a token (even a broad one) cannot decide
    expect((await call("POST", `/v1/ops/proposals/${id}/approve`, agent, { idempotencyKey: idem() })).statusCode).toBe(403);
    expect((await call("POST", `/v1/ops/proposals/${id}/reject`, agent, { idempotencyKey: idem() })).statusCode).toBe(403);
    const ak = idem();
    const ok = await call("POST", `/v1/ops/proposals/${id}/approve`, staffCookie, { note: "ok", idempotencyKey: ak });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ status: "executed", result: { refundState: "succeeded" } });
    expect(await refundRows(p.order.id)).toHaveLength(1);
    const again = await call("POST", `/v1/ops/proposals/${id}/approve`, staffCookie, { idempotencyKey: idem() });
    expect(again.statusCode).toBe(200);
    expect(again.json().status).toBe("executed");
    expect(await refundRows(p.order.id)).toHaveLength(1);
    expect((await call("POST", `/v1/ops/proposals/${id}/reject`, staffCookie, { idempotencyKey: idem() })).statusCode).toBe(409);
    // cap: more than the remaining payment is refused and the proposal stays pending
    const big = (await propose(agent, { orderId: p.order.id, amountMinor: 999_999 })).json();
    const over = await call("POST", `/v1/ops/proposals/${big.id}/approve`, staffCookie, { idempotencyKey: idem() });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe("refund_exceeds_payment");
    expect((await call("GET", "/v1/ops/proposals?status=pending", agent)).json().proposals.map((x: Json) => x.id)).toContain(big.id);
    expect(await refundRows(p.order.id)).toHaveLength(1);
    // non-admin staff are held to the care refund cap
    const opsStaff = await staffSession(`opsstaff-${RUN}@example.com`, ["ops"]);
    const cap = Number(careRefundCapMinor("EUR"));
    const capped = (await propose(agent, { orderId: p.order.id, amountMinor: cap + 1 })).json();
    const c403 = await call("POST", `/v1/ops/proposals/${capped.id}/approve`, opsStaff, { idempotencyKey: idem() });
    expect(c403.statusCode).toBe(403);
    expect(c403.json().code).toBe("refund_limit_exceeded");
    // reject flow
    const rj = (await propose(agent, { orderId: p.order.id, amountMinor: 500 })).json();
    const rr = await call("POST", `/v1/ops/proposals/${rj.id}/reject`, staffCookie, { note: "no", idempotencyKey: idem() });
    expect(rr.json()).toMatchObject({ status: "rejected", decisionNote: "no" });
    expect((await call("POST", `/v1/ops/proposals/${rj.id}/reject`, staffCookie, { idempotencyKey: idem() })).json().status).toBe("rejected");
    expect((await call("POST", `/v1/ops/proposals/${rj.id}/approve`, staffCookie, { idempotencyKey: idem() })).statusCode).toBe(409);
    // audit rows
    const [au] = (await db.execute(sql`select count(*)::int as n from audit_log where action in ('proposal.create','proposal.approve','proposal.reject')`)).rows as { n: number }[];
    expect(au!.n).toBeGreaterThanOrEqual(4);
  });

  /** A paid order plus a second payment of the same amount (captured later), so a refund can land on either. */
  async function orderWithTwoPayments() {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    await db.execute(sql`insert into payments (intent_id, order_id, rail, provider_payment_id, amount_minor, currency, captured_at)
      select intent_id, order_id, rail, provider_payment_id || '-second', amount_minor, currency, now() + interval '1 second' from payments where order_id = ${p.order.id}`);
    const rows = (await db.execute(sql`select id, amount_minor::text as amt from payments where order_id = ${p.order.id} order by captured_at`)).rows as { id: string; amt: string }[];
    expect(rows).toHaveLength(2);
    return { p, amount: Number(rows[0]!.amt) };
  }

  it("a retried approve after a provider 502 resumes the same refund (never a second payment) and settles the proposal", async () => {
    const { p, amount } = await orderWithTwoPayments();
    const agent = await tokenHeaders(["orders:read", "orders:write"]);
    const prop = (await propose(agent, { orderId: p.order.id, amountMinor: amount })).json();
    fake.failNext("refund", new RailError("transient", "timeout"));
    const first = await call("POST", `/v1/ops/proposals/${prop.id}/approve`, staffCookie, { idempotencyKey: idem() });
    expect(first.statusCode).toBe(502);
    expect(await refundRows(p.order.id)).toHaveLength(1);
    const retry = await call("POST", `/v1/ops/proposals/${prop.id}/approve`, staffCookie, { idempotencyKey: idem() });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toMatchObject({ status: "executed", result: { refundState: "succeeded" } });
    expect(await refundRows(p.order.id)).toHaveLength(1);
  });

  it("a pending refund that settles later (reconciler/webhook path) makes the proposal executed", async () => {
    const { p, amount } = await orderWithTwoPayments();
    const agent = await tokenHeaders(["orders:read", "orders:write"]);
    const prop = (await propose(agent, { orderId: p.order.id, amountMinor: amount })).json();
    fake.nextRefundPending = true;
    const first = await call("POST", `/v1/ops/proposals/${prop.id}/approve`, staffCookie, { idempotencyKey: idem() });
    expect(first.statusCode).toBe(200);
    expect(first.json().status).toBe("approved");
    const [r] = await refundRows(p.order.id);
    expect(r!.state).toBe("pending");
    const retry = await call("POST", `/v1/ops/proposals/${prop.id}/approve`, staffCookie, { idempotencyKey: idem() });
    expect(retry.json().status).toBe("executed");
    expect(await refundRows(p.order.id)).toHaveLength(1);
  });

  it("concurrent double approve makes exactly one refund", async () => {
    const { p, amount } = await orderWithTwoPayments();
    const agent = await tokenHeaders(["orders:read", "orders:write"]);
    const prop = (await propose(agent, { orderId: p.order.id, amountMinor: amount })).json();
    const rs = await Promise.all([1, 2, 3].map(() => call("POST", `/v1/ops/proposals/${prop.id}/approve`, staffCookie, { idempotencyKey: idem() })));
    for (const r of rs) expect([200, 409, 502]).toContain(r.statusCode);
    expect(await refundRows(p.order.id)).toHaveLength(1);
    const final = await call("POST", `/v1/ops/proposals/${prop.id}/approve`, staffCookie, { idempotencyKey: idem() });
    expect(final.json().status).toBe("executed");
    expect(await refundRows(p.order.id)).toHaveLength(1);
  });

  it("cumulative cap: two proposals under the cap but over it together; second approve by ops is rejected", async () => {
    const cap = Number(careRefundCapMinor("EUR"));
    const p = await paidOrder([{ variantId: cheap, qty: Math.ceil((cap * 1.5) / 2500) }]); // payment comfortably above 2 x 0.6 cap
    const agent = await tokenHeaders(["orders:read", "orders:write"]);
    const opsStaff = await staffSession(`opscap-${RUN}@example.com`, ["ops"]);
    const each = Math.floor(cap * 0.6);
    const a = (await propose(agent, { orderId: p.order.id, amountMinor: each })).json();
    const b = (await propose(agent, { orderId: p.order.id, amountMinor: each })).json();
    expect((await call("POST", `/v1/ops/proposals/${a.id}/approve`, opsStaff, { idempotencyKey: idem() })).statusCode).toBe(200);
    const second = await call("POST", `/v1/ops/proposals/${b.id}/approve`, opsStaff, { idempotencyKey: idem() });
    expect(second.statusCode).toBe(403);
    expect(second.json().code).toBe("refund_limit_exceeded");
    expect(await refundRows(p.order.id)).toHaveLength(1);
  });

  it("staff cannot approve their own proposal; concurrent propose with one key yields one proposal", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const me = await staffSession(`selfprop-${RUN}@example.com`, ["admin"]);
    const mine = await propose(me, { orderId: p.order.id, amountMinor: 100 });
    expect(mine.statusCode).toBe(200);
    const denied = await call("POST", `/v1/ops/proposals/${mine.json().id}/approve`, me, { idempotencyKey: idem() });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("self_approval");
    expect((await call("POST", `/v1/ops/proposals/${mine.json().id}/approve`, staffCookie, { idempotencyKey: idem() })).statusCode).toBe(200);
    const agent = await tokenHeaders(["orders:read", "orders:write"]);
    const key = idem();
    const rs = await Promise.all([1, 2, 3].map(() => propose(agent, { orderId: p.order.id, amountMinor: 50 }, key)));
    for (const r of rs) expect(r.statusCode).toBe(200);
    expect(new Set(rs.map((r) => r.json().id)).size).toBe(1);
  });

  it("reports: daily ops shape and sums, pnl per currency, whitelisted metrics", async () => {
    const rep = await tokenHeaders(["reports:read"]);
    const fin = await tokenHeaders(["finance:read"]);
    const d = await call("GET", "/v1/reports/daily-ops", rep);
    expect(d.statusCode).toBe(200);
    const day = d.json();
    expect(day.today.date).toBe(today());
    expect(Object.keys(day.openAlerts).sort()).toEqual(["critical", "info", "warn"]);
    const [paid] = (await db.execute(sql`select count(*)::int as n from orders where state = 'paid' and placed_at >= date_trunc('day', now() at time zone 'UTC')`)).rows as { n: number }[];
    const paidToday = (day.today.ordersByState as Json[]).find((s) => s.state === "paid")?.count ?? 0;
    expect(paidToday).toBe(paid!.n);
    const [rf] = (await db.execute(sql`select count(*)::int as n, coalesce(sum(amount_minor),0)::text as s from refunds where state <> 'failed' and created_at >= date_trunc('day', now() at time zone 'UTC')`)).rows as { n: number; s: string }[];
    const usd = (day.today.refunds as Json[]).find((r) => r.currency === "EUR");
    expect(usd.count).toBe(rf!.n);
    expect(usd.amountMinor).toBe(Number(rf!.s));
    expect((await call("GET", "/v1/reports/daily-ops", fin)).statusCode).toBe(403);

    const pnl = await call("GET", `/v1/reports/pnl?from=${today()}&to=${today()}`, fin);
    expect(pnl.statusCode).toBe(200);
    const u = (pnl.json().currencies as Json[]).find((c) => c.currency === "EUR");
    expect(u).toBeDefined();
    for (const k of ["revenueMinor", "refundsMinor", "netRevenueMinor", "closingDeferredRevenueMinor"]) expect(Number.isInteger(u[k])).toBe(true);
    expect(u.netRevenueMinor).toBe(u.revenueMinor - u.refundsMinor);
    expect((await call("GET", `/v1/reports/pnl?from=${today()}&to=${today()}`, rep)).statusCode).toBe(403);
    expect((await call("GET", `/v1/reports/pnl?from=2020-01-01&to=${today()}`, fin)).statusCode).toBe(400);

    const m = await call("GET", `/v1/reports/metrics/orders_placed?from=${today()}&to=${today()}`, rep);
    expect(m.statusCode).toBe(200);
    expect(m.json().total[0].value).toBeGreaterThanOrEqual(1);
    const mr = await call("GET", `/v1/reports/metrics/refunds_total_minor?from=${today()}&to=${today()}`, rep);
    expect(mr.json().total.find((t: Json) => t.currency === "EUR").value).toBe(Number(rf!.s));
    expect((await call("GET", `/v1/reports/metrics/drop_table?from=${today()}&to=${today()}`, rep)).statusCode).toBe(400);
  });
});
