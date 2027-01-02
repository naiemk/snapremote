import { delegateCreator } from "./delegate.js";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, createDb, deliveryWindows, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations,
} from "@snapremote/db";
import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";

process.env.CARE_EVIDENCE_HOSTS = "api.example.test";
const EVIDENCE = "https://api.example.test/v1/media/0b0f6a7e-1c1d-4f6e-9d57-2f6d0b8a1c11/800";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { careRefundCapMinor } from "../src/routes/care.js";
import { refundPayment } from "../src/payments/service.js";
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

describe.skipIf(!available)("care issues: buyer reports, ops triages and credits", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let staffCookie: Record<string, string>;
  let usArea: string;
  let usWindow: string;
  let cheap: string; // 2500
  let pricey: string; // 7000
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
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, createdBy: await delegateCreator(db) });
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
      await admin.query(`create database care_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/care_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    fake = new FakeRail({ webhookSecret: "fake-secret" });
    rails = new Rails([fake], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    await seedBootstrapAdmin(db, `ops-${RUN}@example.com`, "correct-horse-battery"); // first, so test keys can be delegated by this staff admin
    opsAdmin = await tokenHeaders(["areas:read", "areas:write", "countries:read", "countries:write"]);
    usArea = await mkArea("US", `us-all-${RUN}`);
    await mkArea("IR", `ir-all-${RUN}`);
    const w = await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    expect(w.statusCode).toBe(200);
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    cheap = await addProduct(`roses-${RUN}`, 2500, "US");
    pricey = await addProduct(`orchid-${RUN}`, 7000, "US");

    // A staff (TOTP) session: claiming needs a user principal.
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
      await admin.query(`drop database if exists care_${RUN} with (force)`);
      await admin.end();
    }
  });

  const idem = () => `care-key-${++seq}-${Date.now()}`;
  const report = (h: Record<string, string>, p: Json, key = idem()) => call("POST", "/v1/care/issues", h, { category: "damaged", message: "The roses arrived wilted", ...p, idempotencyKey: key });

  it("buyer reports a problem on a delivery line; replay is idempotent; buyer sees only own, no internal notes", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]);
    const itemId = p.order.deliveries[0].items[0].id as string;
    const key = idem();
    const r1 = await report(p.h, { orderId: p.order.id, deliveryId: p.deliveryId, orderItemId: itemId, attachments: [EVIDENCE] }, key);
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toMatchObject({ replayed: false, issue: { status: "open", category: "damaged", orderItemId: itemId } });
    expect(r1.json().issue.messages[0].attachments).toEqual([EVIDENCE]);
    const r2 = await report(p.h, { orderId: p.order.id, deliveryId: p.deliveryId }, key);
    expect(r2.json()).toMatchObject({ replayed: true, issue: { id: r1.json().issue.id } });
    expect((await call("GET", "/v1/care/issues", p.h)).json().issues).toHaveLength(1);
    // evidence must be https
    expect((await report(p.h, { orderId: p.order.id, attachments: ["http://example.com/p.jpg"] })).statusCode).toBe(400);
    // buyer reply is idempotent
    const rk = idem();
    const rep = await call("POST", `/v1/care/issues/${r1.json().issue.id}/messages`, p.h, { message: "More detail", idempotencyKey: rk });
    expect(rep.statusCode).toBe(200);
    await call("POST", `/v1/care/issues/${r1.json().issue.id}/messages`, p.h, { message: "More detail", idempotencyKey: rk });
    expect((await call("GET", `/v1/care/issues/${r1.json().issue.id}`, p.h)).json().messages).toHaveLength(2);
  });

  it("negatives: foreign order/issue is 404, anonymous 401, buyers and tokens without scope cannot use ops routes, staff cannot use buyer routes", async () => {
    const a = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const b = await paidOrder([{ variantId: cheap, qty: 1 }]);
    expect((await report(b.h, { orderId: a.order.id })).statusCode).toBe(404);
    const mine = (await report(a.h, { orderId: a.order.id })).json().issue;
    expect((await call("GET", `/v1/care/issues/${mine.id}`, b.h)).statusCode).toBe(404);
    expect((await call("POST", `/v1/care/issues/${mine.id}/messages`, b.h, { message: "hi there", idempotencyKey: idem() })).statusCode).toBe(404);
    expect((await call("GET", "/v1/care/issues", b.h)).json().issues).toHaveLength(0);
    // a delivery of another order is not valid for this order
    expect((await report(a.h, { orderId: a.order.id, deliveryId: b.deliveryId })).statusCode).toBe(404);
    expect((await call("POST", "/v1/care/issues", {}, { orderId: a.order.id, category: "other", message: "hello", idempotencyKey: idem() })).statusCode).toBe(401);
    expect((await call("GET", "/v1/ops/care/issues", {})).statusCode).toBe(401);
    expect((await call("GET", "/v1/ops/care/issues", a.h)).statusCode).toBe(403);
    expect((await call("GET", `/v1/ops/customers/${a.order.userId ?? mine.id}`, a.h)).statusCode).toBe(403);
    const readOnly = await tokenHeaders(["care:read"]);
    expect((await call("GET", "/v1/ops/care/issues", readOnly)).statusCode).toBe(200);
    expect((await call("POST", `/v1/ops/care/issues/${mine.id}/reply`, readOnly, { body: "x", idempotencyKey: idem() })).statusCode).toBe(403);
    expect((await call("POST", `/v1/ops/care/issues/${mine.id}/resolve`, readOnly, { resolution: "no_action", note: "nope", idempotencyKey: idem() })).statusCode).toBe(403);
    // staff and tokens are not buyers
    expect((await call("GET", "/v1/care/issues", staffCookie)).statusCode).toBe(403);
    expect((await report(readOnly, { orderId: a.order.id })).statusCode).toBe(403);
  });

  it("issue to credit: triage, reply, internal note hidden from buyer, resolve with refund through the refund service", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]); // 5900 paid
    const issue = (await report(p.h, { orderId: p.order.id, deliveryId: p.deliveryId })).json().issue;
    const ops = await tokenHeaders(["care:read", "care:write", "care:refund", "customers:read"]);
    const list = await call("GET", "/v1/ops/care/issues?status=open", ops);
    expect(list.json().issues.map((i: Json) => i.id)).toContain(issue.id);
    expect(JSON.stringify(list.json())).not.toContain("@example.com");
    const detail = await call("GET", `/v1/ops/care/issues/${issue.id}`, ops);
    expect(detail.json()).toMatchObject({ buyer: { email: expect.stringContaining("@") }, order: { refundableMinor: 5900, totalMinor: 5900 } });
    const tri = await call("POST", `/v1/ops/care/issues/${issue.id}/triage`, ops, { status: "in_progress", idempotencyKey: idem() });
    expect(tri.json().status).toBe("in_progress");
    const macros = await call("GET", "/v1/ops/care/macros", ops);
    expect(macros.json().macros.every((m: Json) => m.body.en && m.body.fa)).toBe(true);
    expect((await call("POST", `/v1/ops/care/issues/${issue.id}/reply`, ops, { body: "Internal: check vendor", internal: true, idempotencyKey: idem() })).statusCode).toBe(200);
    expect((await call("POST", `/v1/ops/care/issues/${issue.id}/reply`, ops, { body: "Sorry, looking into it", idempotencyKey: idem() })).statusCode).toBe(200);
    const buyerView = (await call("GET", `/v1/care/issues/${issue.id}`, p.h)).json();
    expect(buyerView.messages.map((m: Json) => m.body)).toEqual(["The roses arrived wilted", "Sorry, looking into it"]);

    // amount above the order is refused; no refund row appears
    const tooMuch = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, ops, { resolution: "refund", amountMinor: 6000, note: "too much", idempotencyKey: idem() });
    expect(tooMuch.statusCode).toBe(409);
    expect((await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, ops, { resolution: "refund", note: "no amount", idempotencyKey: idem() })).statusCode).toBe(422);
    const noRefundScope = await tokenHeaders(["care:read", "care:write"]);
    expect((await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, noRefundScope, { resolution: "refund", amountMinor: 1000, note: "no scope", idempotencyKey: idem() })).statusCode).toBe(403);

    const key = idem();
    const res = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, ops, { resolution: "refund", amountMinor: 2500, note: "Wilted roses", buyerMessage: "We refunded 25.00", idempotencyKey: key });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ replayed: false, refund: { amountMinor: 2500, state: "succeeded" }, issue: { status: "resolved", resolution: "refund" } });
    const [row] = (await db.execute(sql`select count(*)::int as n from refunds where order_id = ${p.order.id}`)).rows as { n: number }[];
    expect(row!.n).toBe(1);
    // the refund reason can reach the buyer (PayPal note_to_payer): no staff note in it
    const [rr] = (await db.execute(sql`select reason from refunds where order_id = ${p.order.id}`)).rows as { reason: string }[];
    expect(rr!.reason).toBe(`Care issue ${issue.ref}`);
    expect(rr!.reason).not.toContain("Wilted roses");
    // replay with the same key: same result, no second refund
    const again = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, ops, { resolution: "refund", amountMinor: 2500, note: "Wilted roses", idempotencyKey: key });
    expect(again.json()).toMatchObject({ replayed: true, refund: { id: res.json().refund.id } });
    // a different key on a resolved issue conflicts
    expect((await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, ops, { resolution: "refund", amountMinor: 100, note: "again", idempotencyKey: idem() })).statusCode).toBe(409);
    const after = (await call("GET", `/v1/care/issues/${issue.id}`, p.h)).json();
    expect(after.status).toBe("resolved");
    expect(after.messages.at(-1).body).toBe("We refunded 25.00");
    expect((await call("POST", `/v1/care/issues/${issue.id}/messages`, p.h, { message: "thanks", idempotencyKey: idem() })).statusCode).toBe(409);
    // ledger stayed balanced after the credit
    const [bal] = (await db.execute(sql`select (coalesce(sum(debit_minor),0) - coalesce(sum(credit_minor),0))::text as s from journal_lines`)).rows as { s: string }[];
    expect(bal!.s).toBe("0");
    // audit rows exist for the staff mutations
    const acts = ((await db.execute(sql`select action from audit_log where entity_id = ${issue.id}`)).rows as { action: string }[]).map((r) => r.action);
    expect(acts).toEqual(expect.arrayContaining(["care.issue.create", "care.issue.triage", "care.issue.reply", "care.issue.resolve"]));
  });

  it("role limit: ops-like credit above the cap is 403; admin is uncapped; customer 360 shows the picture", async () => {
    const p = await paidOrder([{ variantId: pricey, qty: 2 }]); // 14000, free delivery
    const issue = (await report(p.h, { orderId: p.order.id })).json().issue;
    const ops = await tokenHeaders(["care:read", "care:write", "care:refund", "customers:read"]);
    const over = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, ops, { resolution: "refund", amountMinor: 10001, note: "big credit", idempotencyKey: idem() });
    expect(over.statusCode).toBe(403);
    expect(over.json().code).toBe("refund_limit_exceeded");
    expect((await call("GET", `/v1/ops/care/issues/${issue.id}`, ops)).json().status).toBe("open");
    const admin = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, { resolution: "refund", amountMinor: 12000, note: "big credit", idempotencyKey: idem() });
    expect(admin.statusCode).toBe(200);
    expect(admin.json().refund.amountMinor).toBe(12000);

    const uid = (await call("GET", `/v1/ops/care/issues/${issue.id}`, ops)).json().userId as string;
    const c360 = await call("GET", `/v1/ops/customers/${uid}`, ops);
    expect(c360.statusCode).toBe(200);
    expect(c360.json()).toMatchObject({ stats: { orderCount: 1, openIssues: 0, totals: [{ currency: "EUR", orderCount: 1, lifetimeMinor: 14000, refundedMinor: 12000 }] }, issues: [{ id: issue.id }] });
    const found = await call("GET", `/v1/ops/customers?q=${encodeURIComponent(c360.json().customer.email.slice(0, 8))}`, ops);
    expect(found.json().customers.map((x: Json) => x.id)).toContain(uid);
    // a no-action resolution takes no amount
    const i2 = (await report(p.h, { orderId: p.order.id })).json().issue;
    expect((await call("POST", `/v1/ops/care/issues/${i2.id}/resolve`, ops, { resolution: "no_action", amountMinor: 100, note: "nothing", idempotencyKey: idem() })).statusCode).toBe(422);
    expect((await call("POST", `/v1/ops/care/issues/${i2.id}/resolve`, ops, { resolution: "no_action", note: "delivered ok", idempotencyKey: idem() })).json().issue.status).toBe("resolved");
  });

  const resolveBody = (o: Json) => ({ note: "internal note XYZ", idempotencyKey: idem(), ...o });
  const refundsOf = async (orderId: string) => (await db.execute(sql`select id, state, reason, idempotency_key, care_issue_id from refunds where order_id = ${orderId} order by created_at`)).rows as Json[];

  it("an ops-role staff user hits the cumulative per-order cap across issues; admin can go beyond; caps are per currency", async () => {
    expect(careRefundCapMinor("EUR")).toBe(10000);
    expect(careRefundCapMinor("SEK")).toBe(100000);
    expect(careRefundCapMinor("AED")).toBe(36500);
    expect(careRefundCapMinor("IRR")).toBe(100_000_000);
    expect(careRefundCapMinor("XYZ")).toBeNull(); // routes answer 422 refund_cap_unconfigured for non-admins
    const ops = await staffSession(`ops-role-${RUN}@example.com`, ["ops"]);
    const p = await paidOrder([{ variantId: pricey, qty: 2 }]); // 14000
    const issues: Json[] = [];
    for (let n = 0; n < 3; n++) issues.push((await report(p.h, { orderId: p.order.id })).json().issue);
    const res = (i: Json, amountMinor: number) => call("POST", `/v1/ops/care/issues/${i.id}/resolve`, ops, resolveBody({ resolution: "refund", amountMinor }));
    expect((await res(issues[0], 6000)).statusCode).toBe(200);
    expect((await res(issues[1], 4000)).statusCode).toBe(200);
    const over = await res(issues[2], 1);
    expect(over.statusCode).toBe(403);
    expect(over.json().code).toBe("refund_limit_exceeded");
    expect((await call("GET", `/v1/ops/care/issues/${issues[2].id}`, ops)).json().status).toBe("open");
    // the claim was released: an admin can still resolve it
    expect((await call("POST", `/v1/ops/care/issues/${issues[2].id}/resolve`, staffCookie, resolveBody({ resolution: "refund", amountMinor: 1 }))).statusCode).toBe(200);
    const rows = await refundsOf(p.order.id);
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.reason).toMatch(/^Care issue CI-[0-9A-F]{8}$/);
      expect(r.reason).not.toContain("XYZ");
    }
  });

  it("concurrent resolves (refund vs no_action): exactly one wins and money matches the outcome", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]);
    const issue = (await report(p.h, { orderId: p.order.id })).json().issue;
    const [a, b] = await Promise.all([
      call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, resolveBody({ resolution: "refund", amountMinor: 1000 })),
      call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, resolveBody({ resolution: "no_action" })),
    ]);
    expect([a!.statusCode, b!.statusCode].sort()).toEqual([200, 409]);
    const final = (await call("GET", `/v1/ops/care/issues/${issue.id}`, staffCookie)).json();
    const live = (await refundsOf(p.order.id)).filter((r) => r.state !== "failed");
    expect(final.status).toBe("resolved");
    expect(live).toHaveLength(final.resolution === "refund" ? 1 : 0);
  });

  it("retry after the refund went through but the issue was not resolved reuses it (never refunds twice)", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]);
    const issue = (await report(p.h, { orderId: p.order.id })).json().issue;
    const [pay] = (await db.execute(sql`select id from payments where order_id = ${p.order.id}`)).rows as { id: string }[];
    // simulate a crash: the credit exists, the issue is claimed but unresolved
    const key = idem();
    await db.execute(sql`update care_issues set resolution_key = ${key} where id = ${issue.id}`);
    const pre = await refundPayment(db, rails, { paymentId: pay!.id, amountMinor: 1500n, reason: `Care issue ${issue.ref}`, idempotencyKey: `care:${issue.id}:0`, careIssueId: issue.id });
    expect(pre.refund.state).toBe("succeeded");
    // another resolver with a different key is locked out while the claim stands
    expect((await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, resolveBody({ resolution: "no_action" }))).statusCode).toBe(409);
    const retry = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, { resolution: "refund", amountMinor: 1500, note: "retry", idempotencyKey: key });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().refund.id).toBe(pre.refund.id);
    expect(await refundsOf(p.order.id)).toHaveLength(1);
  });

  it("a different amount on an issue that already has a credit is a 409 idempotency_conflict, not a second credit", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]);
    const issue = (await report(p.h, { orderId: p.order.id })).json().issue;
    const [pay] = (await db.execute(sql`select id from payments where order_id = ${p.order.id}`)).rows as { id: string }[];
    const pre = await refundPayment(db, rails, { paymentId: pay!.id, amountMinor: 1500n, reason: `Care issue ${issue.ref}`, idempotencyKey: `care:${issue.id}:0`, careIssueId: issue.id });
    expect(pre.refund.state).toBe("succeeded");
    const res = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, { resolution: "refund", amountMinor: 500, note: "other amount", idempotencyKey: idem() });
    expect(res.statusCode).toBe(409);
    expect(res.json().code ?? res.json().error?.code).toBe("idempotency_conflict");
    expect(await refundsOf(p.order.id)).toHaveLength(1);
  });

  it("a second issue on the same order gets its own credit", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]);
    const i1 = (await report(p.h, { orderId: p.order.id })).json().issue;
    expect((await call("POST", `/v1/ops/care/issues/${i1.id}/resolve`, staffCookie, resolveBody({ resolution: "refund", amountMinor: 1000 }))).statusCode).toBe(200);
    const i2 = (await report(p.h, { orderId: p.order.id })).json().issue;
    expect((await call("POST", `/v1/ops/care/issues/${i2.id}/resolve`, staffCookie, resolveBody({ resolution: "refund", amountMinor: 500 }))).statusCode).toBe(200);
    expect(await refundsOf(p.order.id)).toHaveLength(2);
  });

  it("a declined refund does not lock the issue: retry makes a fresh attempt", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 2 }]);
    const issue = (await report(p.h, { orderId: p.order.id })).json().issue;
    fake.failNext("refund", new RailError("declined", "no"));
    const key = idem();
    const body = { resolution: "refund", amountMinor: 1200, note: "try", idempotencyKey: key };
    const first = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, body);
    expect(first.statusCode).toBeGreaterThanOrEqual(400);
    expect((await call("GET", `/v1/ops/care/issues/${issue.id}`, staffCookie)).json().status).not.toBe("resolved");
    const second = await call("POST", `/v1/ops/care/issues/${issue.id}/resolve`, staffCookie, body);
    expect(second.statusCode).toBe(200);
    expect(second.json().refund.state).toBe("succeeded");
    const rows = await refundsOf(p.order.id);
    expect(rows.map((r) => r.state)).toEqual(["failed", "succeeded"]);
    expect(rows[0]!.idempotency_key).not.toBe(rows[1]!.idempotency_key);
  });

  it("evidence must be https, no credentials, on our media host", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    for (const bad of ["https://evil.example/v1/media/x/800", `https://user:pw@api.example.test/v1/media/x/800`, "https://api.example.test/other/x.jpg", "http://api.example.test/v1/media/x/800"]) {
      expect((await report(p.h, { orderId: p.order.id, attachments: [bad] })).statusCode).toBe(400);
    }
    const ok = await report(p.h, { orderId: p.order.id, attachments: [EVIDENCE] });
    expect(ok.statusCode).toBe(200);
  });

  it("concurrent create/reply with the same idempotency key replay instead of failing; a replayed reply writes no second audit row", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const key = idem();
    const both = await Promise.all([report(p.h, { orderId: p.order.id }, key), report(p.h, { orderId: p.order.id }, key)]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(both[0]!.json().issue.id).toBe(both[1]!.json().issue.id);
    expect(both.filter((r) => r.json().replayed).length).toBe(1);
    const issueId = both[0]!.json().issue.id as string;
    const rk = idem();
    const reps = await Promise.all([1, 2].map(() => call("POST", `/v1/care/issues/${issueId}/messages`, p.h, { message: "More detail", idempotencyKey: rk })));
    expect(reps.map((r) => r.statusCode)).toEqual([200, 200]);
    await call("POST", `/v1/care/issues/${issueId}/messages`, p.h, { message: "More detail", idempotencyKey: rk });
    const [n] = (await db.execute(sql`select count(*)::int as n from audit_log where entity_id = ${issueId} and action = 'care.issue.buyer_reply'`)).rows as { n: number }[];
    expect(n!.n).toBe(1);
    expect((await call("GET", `/v1/care/issues/${issueId}`, p.h)).json().messages).toHaveLength(2);
  });

  it("a replayed ops reply writes no second audit row", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const issue = (await report(p.h, { orderId: p.order.id })).json().issue;
    const body = { body: "We are on it", idempotencyKey: idem() };
    const a = await call("POST", `/v1/ops/care/issues/${issue.id}/reply`, staffCookie, body);
    const b = await call("POST", `/v1/ops/care/issues/${issue.id}/reply`, staffCookie, body);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect([a.json().replayed, b.json().replayed]).toEqual([false, true]);
    const [n] = (await db.execute(sql`select count(*)::int as n from audit_log where entity_id = ${issue.id} and action = 'care.issue.reply'`)).rows as { n: number }[];
    expect(n!.n).toBe(1);
  });

  it("an ops reply key reused with a different body is a 409, a true replay is not", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const issue = (await report(p.h, { orderId: p.order.id })).json().issue;
    const key = idem();
    expect((await call("POST", `/v1/ops/care/issues/${issue.id}/reply`, staffCookie, { body: "one", idempotencyKey: key })).statusCode).toBe(200);
    const diff = await call("POST", `/v1/ops/care/issues/${issue.id}/reply`, staffCookie, { body: "two", idempotencyKey: key });
    expect(diff.statusCode).toBe(409);
    expect(diff.json().code ?? diff.json().error?.code).toBe("idempotency_conflict");
    const flag = await call("POST", `/v1/ops/care/issues/${issue.id}/reply`, staffCookie, { body: "one", internal: true, idempotencyKey: key });
    expect(flag.statusCode).toBe(409);
  });
});
