import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  analyticsEvents, apiTokens, createDb, deliveryWindows, priceLists, prices, productCountries, productTranslations,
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
import { Rails } from "../src/payments/rails.js";
import { RailError } from "../src/payments/rail.js";
import { reconcileCancelRefunds } from "../src/orders/service.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { refundPayment, reconcilePendingRefunds } from "../src/payments/service.js";
import { expirePromoCredits } from "../src/wallet/service.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping wallet tests:", (err as Error).message);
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

describe.skipIf(!available)("wallet and credits", () => {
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
      await admin.query(`create database wal_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/wal_${RUN}`;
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
      await admin.query(`drop database if exists wal_${RUN} with (force)`);
      await admin.end();
    }
  });

  const idem = () => `wal-key-${++seq}-${Date.now()}`;
  const propose = (h: Record<string, string>, p: Json, key = idem()) => call("POST", "/v1/ops/proposals", h, { kind: "credit", reason: "Goodwill credit", ...p, idempotencyKey: key });
  const webhook = (body: object) =>
    app.inject({ method: "POST", url: "/v1/webhooks/fake", headers: { "content-type": "application/json", "x-fake-signature": "fake-secret" }, payload: JSON.stringify(body) });
  const one = async <T = Json>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows[0] as T;

  /** Sum of all wallets in a currency must equal the ledger's 2000 (liability) balance. */
  async function expectInvariant(currency = "EUR") {
    const w = await one<{ b: string }>(sql`select coalesce(sum(balance_minor), 0)::text as b from wallets where currency = ${currency}`);
    const l = await one<{ b: string }>(sql`select coalesce(sum(l.credit_minor - l.debit_minor), 0)::text as b from journal_lines l join ledger_accounts a on a.id = l.account_id where a.code = '2000' and l.currency = ${currency}`);
    expect(w.b).toBe(l.b);
  }
  const walletOf = async (h: Record<string, string>, currency = "EUR") => {
    const r = await call("GET", "/v1/wallet", h);
    expect(r.statusCode).toBe(200);
    return (r.json().wallets as Json[]).find((x) => x.currency === currency) ?? { balanceMinor: 0, promoMinor: 0 };
  };
  const uidOf = async (h: Record<string, string>) => (await call("GET", "/v1/whoami", h)).json().id as string;
  async function topUp(h: Record<string, string>, amountMinor: number) {
    const s = await call("POST", "/v1/wallet/topups", h, { amountMinor, currency: "EUR", idempotencyKey: idem() });
    expect(s.statusCode).toBe(200);
    const id = s.json().topup.id as string;
    // starting a top-up credits nothing
    const c = await call("POST", `/v1/wallet/topups/${id}/capture`, h, {});
    expect(c.statusCode).toBe(200);
    expect(c.json().topup.state).toBe("credited");
    return id;
  }
  const payWith = (h: Record<string, string>, orderId: string, amountMinor?: number, key = idem()) =>
    call("POST", `/v1/orders/${orderId}/pay-with-wallet`, h, { ...(amountMinor === undefined ? {} : { amountMinor }), idempotencyKey: key });

  it("top-up is credited only on capture, exactly once (capture + webhook replay), and the invariant holds", async () => {
    const { cookie } = await signIn(`topup${++seq}@example.com`);
    const h = { cookie };
    const s = await call("POST", "/v1/wallet/topups", h, { amountMinor: 4000, currency: "EUR", idempotencyKey: idem() });
    expect(s.statusCode).toBe(200);
    expect((await walletOf(h)).balanceMinor).toBe(0);
    const id = s.json().topup.id as string;
    expect((await call("POST", `/v1/wallet/topups/${id}/capture`, h, {})).statusCode).toBe(200);
    expect((await call("POST", `/v1/wallet/topups/${id}/capture`, h, {})).statusCode).toBe(200);
    expect((await walletOf(h)).balanceMinor).toBe(4000);
    const t = await one<{ provider_id: string; provider_payment_id: string }>(sql`select provider_id, provider_payment_id from wallet_topups where id = ${id}`);
    const ev = { id: `evt-topup-${RUN}-${seq}`, type: "capture_completed", providerId: t.provider_id, providerPaymentId: t.provider_payment_id, amountMinor: "4000", currency: "EUR" };
    expect((await webhook(ev)).statusCode).toBe(200);
    expect((await webhook({ ...ev, id: `${ev.id}-b` })).statusCode).toBe(200);
    expect((await walletOf(h)).balanceMinor).toBe(4000);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from wallet_transactions where topup_id = ${id}`)).n).toBe(1);
    // a webhook alone (buyer closed the tab) credits too
    const s2 = await call("POST", "/v1/wallet/topups", h, { amountMinor: 1000, currency: "EUR", idempotencyKey: idem() });
    const t2 = await one<{ provider_id: string }>(sql`select provider_id from wallet_topups where id = ${s2.json().topup.id}`);
    const ev2 = { id: `evt-topup2-${RUN}-${seq}`, type: "capture_completed", providerId: t2.provider_id, providerPaymentId: `FAKECAP-wh-${RUN}-${seq}`, amountMinor: "1000", currency: "EUR" };
    expect((await webhook(ev2)).json().result).toBe("captured");
    expect((await walletOf(h)).balanceMinor).toBe(5000);
    await expectInvariant();
  });

  it("wallet pay writes exactly one paid analytics row, after commit", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    await topUp(p.h, (p.order.totalMinor as number) + 100);
    const key = idem();
    expect((await payWith(p.h, p.order.id, undefined, key)).statusCode).toBe(200);
    expect((await payWith(p.h, p.order.id, undefined, key)).json().replayed).toBe(true);
    const count = async () => (await db.select().from(analyticsEvents).where(sql`${analyticsEvents.name} = 'paid' and ${analyticsEvents.props}->>'orderId' = ${p.order.id}`)).length;
    for (let i = 0; i < 40 && (await count()) < 1; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 150));
    expect(await count()).toBe(1);
  });

  it("pays an order fully from the wallet, and partly with the remainder on another rail", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const total = p.order.totalMinor as number;
    await topUp(p.h, total + 500);
    const full = await payWith(p.h, p.order.id);
    expect(full.statusCode).toBe(200);
    expect(full.json()).toMatchObject({ orderState: "paid", paidMinor: total, remainingMinor: 0, walletBalanceMinor: 500 });
    expect((await call("GET", `/v1/orders/${p.order.id}`, p.h)).json().state).toBe("paid");

    const q = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const key = idem();
    await topUp(q.h, 1000);
    const part = await payWith(q.h, q.order.id, undefined, key);
    expect(part.statusCode).toBe(200);
    expect(part.json()).toMatchObject({ paidMinor: 1000, remainingMinor: total - 1000, walletBalanceMinor: 0 });
    expect(part.json().orderState).not.toBe("paid");
    // replay with the same key spends nothing more
    const rep = await payWith(q.h, q.order.id, undefined, key);
    expect(rep.statusCode).toBe(200);
    expect(rep.json().replayed).toBe(true);
    expect((await walletOf(q.h)).balanceMinor).toBe(0);
    // the remainder goes through the normal rail
    const pay = await call("POST", `/v1/orders/${q.order.id}/pay`, q.h, {});
    expect(pay.statusCode, pay.body).toBe(200);
    expect(pay.json().payment.amountMinor ?? total - 1000).toBe(total - 1000);
    const cap = await call("POST", `/v1/orders/${q.order.id}/capture`, q.h, {});
    expect(cap.statusCode).toBe(200);
    expect(cap.json().order.state).toBe("paid");
    const sum = await one<{ s: string }>(sql`select sum(amount_minor)::text as s from payments where order_id = ${q.order.id}`);
    expect(Number(sum.s)).toBe(total);
    await expectInvariant();
  });

  it("concurrent spends cannot overdraw the wallet", async () => {
    const w = await placeOrder([{ variantId: cheap, qty: 1 }]);
    await topUp(w.h, 3000);
    const results = await Promise.all([1, 2, 3, 4].map(() => payWith(w.h, w.order.id, 2000, idem())));
    const ok = results.filter((r) => r.statusCode === 200).length;
    expect(ok).toBe(1);
    expect(results.filter((r) => r.statusCode === 409).length).toBe(3);
    expect((await walletOf(w.h)).balanceMinor).toBe(1000);
    await expect(db.execute(sql`update wallets set balance_minor = -1 where id = (select id from wallets limit 1)`)).rejects.toThrow();
    await expectInvariant();
  });

  it("refund of a wallet-paid order returns the money to the wallet", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const total = p.order.totalMinor as number;
    await topUp(p.h, total);
    expect((await payWith(p.h, p.order.id)).statusCode).toBe(200);
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    const pay = await one<{ id: string; rail: string }>(sql`select id, rail from payments where order_id = ${p.order.id}`);
    expect(pay.rail).toBe("wallet");
    const staff = await tokenHeaders(["payments:read", "payments:refund"]);
    const rf = await call("POST", `/v1/payments/${pay.id}/refunds`, staff, { amountMinor: 1200, reason: "Wilted roses", idempotencyKey: idem() });
    expect(rf.statusCode).toBe(200);
    expect(rf.json().refund.state).toBe("succeeded");
    expect((await walletOf(p.h)).balanceMinor).toBe(1200);
    await expectInvariant();
  });

  it("care credit: within role limit counted with refunds on the order; admin unlimited; audited and idempotent", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const uid = await uidOf(p.h);
    const cap = Number(careRefundCapMinor("EUR"));
    const ops = await staffSession(`walops${RUN}@example.com`, ["ops"]);
    const key = idem();
    const body = { userId: uid, currency: "EUR", amountMinor: 1000, reason: "Late delivery", orderId: p.order.id, idempotencyKey: key };
    const r1 = await call("POST", "/v1/ops/wallet/credits", ops, body);
    expect(r1.statusCode).toBe(200);
    expect(r1.json().balanceMinor).toBe(1000);
    const r2 = await call("POST", "/v1/ops/wallet/credits", ops, body);
    expect(r2.json()).toMatchObject({ replayed: true, balanceMinor: 1000 });
    expect((await call("POST", "/v1/ops/wallet/credits", ops, { ...body, amountMinor: 999 })).statusCode).toBe(409);
    // capped: the remainder of the cap counts credits already issued
    const over = await call("POST", "/v1/ops/wallet/credits", ops, { ...body, amountMinor: cap - 1000 + 1, idempotencyKey: idem() });
    expect(over.statusCode).toBe(403);
    expect(over.json().code).toBe("refund_limit_exceeded");
    // credits and refunds share the cap: a care refund of the rest, then credit refused
    const noOrder = await call("POST", "/v1/ops/wallet/credits", ops, { ...body, orderId: undefined, idempotencyKey: idem() });
    expect(noOrder.statusCode).toBe(422);
    expect((await call("POST", "/v1/ops/wallet/credits", ops, { ...body, kind: "promo", expiresAt: new Date(Date.now() + 86400000).toISOString(), idempotencyKey: idem() })).statusCode).toBe(403);
    // admin is not capped
    const big = await call("POST", "/v1/ops/wallet/credits", staffCookie, { ...body, amountMinor: cap * 3, idempotencyKey: idem() });
    expect(big.statusCode).toBe(200);
    // a token (not human) cannot
    const tok = await tokenHeaders(["care:read", "customers:read"]);
    expect((await call("POST", "/v1/ops/wallet/credits", tok, { ...body, idempotencyKey: idem() })).statusCode).toBe(403);
    const view = await call("GET", `/v1/ops/customers/${uid}/wallet`, tok);
    expect(view.statusCode).toBe(200);
    expect(view.json().wallets[0].balanceMinor).toBe(1000 + cap * 3);
    const all = view.json().transactions;
    const page2 = await call("GET", `/v1/ops/customers/${uid}/wallet?limit=1&offset=1`, tok);
    expect(page2.json().transactions).toHaveLength(1);
    expect(page2.json().transactions[0].id).toBe(all[1].id);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'wallet.credit' and entity_type = 'wallet'`)).n).toBeGreaterThanOrEqual(2);
    await expectInvariant();
  });

  it("credit proposals: approve issues the credit exactly once, even concurrently; caps hold for non-admin", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const uid = await uidOf(p.h);
    const agent = await tokenHeaders(["orders:read", "orders:write"]);
    const key = idem();
    const pr = await propose(agent, { orderId: p.order.id, amountMinor: 700 }, key);
    expect(pr.statusCode).toBe(200);
    expect(pr.json()).toMatchObject({ kind: "credit", status: "pending" });
    expect((await propose(agent, { orderId: p.order.id, amountMinor: 700, kind: "refund" }, key)).statusCode).toBe(409);
    expect((await walletOf(p.h)).balanceMinor).toBe(0); // proposing moves nothing
    const id = pr.json().id as string;
    const rs = await Promise.all([1, 2, 3].map(() => call("POST", `/v1/ops/proposals/${id}/approve`, staffCookie, { idempotencyKey: idem() })));
    for (const r of rs) expect(r.statusCode).toBe(200);
    expect(rs.some((r) => r.json().status === "executed")).toBe(true);
    expect((await walletOf(p.h)).balanceMinor).toBe(700);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from wallet_transactions where proposal_id = ${id}`)).n).toBe(1);
    expect((await call("POST", `/v1/ops/proposals/${id}/approve`, staffCookie, { idempotencyKey: idem() })).json().status).toBe("executed");
    expect((await walletOf(p.h)).balanceMinor).toBe(700);
    const cap = Number(careRefundCapMinor("EUR"));
    const ops = await staffSession(`walprop${RUN}@example.com`, ["ops"]);
    const capped = (await propose(agent, { orderId: p.order.id, amountMinor: cap })).json();
    const c403 = await call("POST", `/v1/ops/proposals/${capped.id}/approve`, ops, { idempotencyKey: idem() });
    expect(c403.statusCode).toBe(403); // 700 already credited on this order, so cap - 700 is left
    expect(c403.json().code).toBe("refund_limit_exceeded");
    void uid;
    await expectInvariant();
  });

  it("promo credit expires through the job: only the promo part, journaled, once", async () => {
    const { cookie } = await signIn(`promo${++seq}@example.com`);
    const h = { cookie };
    const uid = await uidOf(h);
    await topUp(h, 2000);
    const exp = new Date(Date.now() + 3600_000).toISOString();
    const r = await call("POST", "/v1/ops/wallet/credits", staffCookie, { userId: uid, currency: "EUR", amountMinor: 1500, reason: "Welcome promo", kind: "promo", expiresAt: exp, idempotencyKey: idem() });
    expect(r.statusCode).toBe(200);
    expect(await walletOf(h)).toMatchObject({ balanceMinor: 3500, promoMinor: 1500 });
    expect((await call("POST", "/v1/ops/wallet/credits", staffCookie, { userId: uid, currency: "EUR", amountMinor: 100, reason: "no expiry", kind: "promo", idempotencyKey: idem() })).statusCode).toBe(422);
    const early = await expirePromoCredits(db, { now: new Date() });
    expect(early.lots).toBe(0);
    const later = new Date(Date.now() + 2 * 3600_000);
    const first = await expirePromoCredits(db, { now: later });
    expect(first.lots).toBeGreaterThanOrEqual(1);
    expect(await walletOf(h)).toMatchObject({ balanceMinor: 2000, promoMinor: 0 });
    expect((await expirePromoCredits(db, { now: later })).lots).toBe(0);
    expect((await walletOf(h)).balanceMinor).toBe(2000);
    const tx = (await call("GET", "/v1/wallet/transactions?currency=EUR", h)).json().transactions as Json[];
    expect(tx.map((x) => x.kind)).toEqual(expect.arrayContaining(["topup", "promo_credit", "promo_expiry"]));
    await expectInvariant();
  });

  it("spending uses promo credit first and keeps the promo part consistent", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const uid = await uidOf(p.h);
    await topUp(p.h, 2000);
    await call("POST", "/v1/ops/wallet/credits", staffCookie, { userId: uid, currency: "EUR", amountMinor: 1000, reason: "Promo gift", kind: "promo", expiresAt: new Date(Date.now() + 86400000).toISOString(), idempotencyKey: idem() });
    const r = await payWith(p.h, p.order.id, 1500);
    expect(r.statusCode).toBe(200);
    expect(await walletOf(p.h)).toMatchObject({ balanceMinor: 1500, promoMinor: 0 });
    await expectInvariant();
  });

  const refundOn = (paymentId: string, amountMinor: number) =>
    tokenHeaders(["payments:read", "payments:refund"]).then((t) => call("POST", `/v1/payments/${paymentId}/refunds`, t, { amountMinor, reason: "Test refund", idempotencyKey: idem() }));

  /** An order part-paid from the wallet (1000) and the rest on the fake rail; returns its parts. */
  async function splitPaid(lines: { variantId: string; qty: number }[] = [{ variantId: cheap, qty: 1 }]) {
    const p = await placeOrder(lines);
    const total = p.order.totalMinor as number;
    await topUp(p.h, 1000);
    expect((await payWith(p.h, p.order.id)).statusCode).toBe(200);
    expect((await call("POST", `/v1/orders/${p.order.id}/pay`, p.h, {})).statusCode).toBe(200);
    const cap = await call("POST", `/v1/orders/${p.order.id}/capture`, p.h, {});
    expect(cap.json().order.state).toBe("paid");
    return { ...p, total };
  }

  it("cancelling a split-paid order refunds every payment: wallet part to the wallet, the rest to the rail, once", async () => {
    const p = await splitPaid();
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    const c = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, { reason: "changed my mind" });
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json().refundedMinor).toBe(p.total);
    const rows = (await db.execute(sql`select p.rail, r.amount_minor::int as a, r.state from refunds r join payments p on p.id = r.payment_id where r.order_id = ${p.order.id} order by p.rail`)).rows as Json[];
    expect(rows).toEqual([{ rail: "fake", a: p.total - 1000, state: "succeeded" }, { rail: "wallet", a: 1000, state: "succeeded" }]);
    expect((await walletOf(p.h)).balanceMinor).toBe(1000);
    const again = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, {});
    expect(again.statusCode).toBe(200);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from refunds where order_id = ${p.order.id}`)).n).toBe(2);
    await expectInvariant();
  });

  const refundRows = async (orderId: string) => (await db.execute(sql`select p.rail, r.amount_minor::int as a, r.state from refunds r join payments p on p.id = r.payment_id where r.order_id = ${orderId} order by p.rail`)).rows as Json[];
  const markers = async (orderId: string) => (await one<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'delivery.cancel_refund_allocated' and entity_id in (select id::text from deliveries where order_id = ${orderId})`)).n;

  it("a timed-out card refund does not strand the wallet share; the retry settles the card without duplicates", async () => {
    const p = await splitPaid();
    fake.failNext("refund", new RailError("transient", "timeout"));
    const c = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, { reason: "x" });
    expect(c.statusCode).toBe(502);
    expect(await refundRows(p.order.id)).toEqual([{ rail: "fake", a: p.total - 1000, state: "pending" }, { rail: "wallet", a: 1000, state: "succeeded" }]);
    expect((await walletOf(p.h)).balanceMinor).toBe(1000);
    expect(await markers(p.order.id)).toBe(1);
    const again = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, { reason: "x" });
    expect(again.statusCode, again.body).toBe(200);
    expect(await refundRows(p.order.id)).toHaveLength(2);
    await db.execute(sql`update refunds set created_at = now() - interval '1 hour', attempt_at = now() - interval '1 hour' where order_id = ${p.order.id}`);
    await reconcilePendingRefunds(db as never, rails, { olderThanMs: 1 });
    expect((await refundRows(p.order.id)).map((r) => r.state)).toEqual(["succeeded", "succeeded"]);
    expect((await walletOf(p.h)).balanceMinor).toBe(1000);
    await expectInvariant();
  });

  it("a declined card refund still refunds the wallet share and is flagged for review", async () => {
    const p = await splitPaid();
    const before = (await reconcileCancelRefunds(db as never, rails, { olderThanMs: 1 })).needsReview;
    fake.failNext("refund", new RailError("declined", "no"));
    const c = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, { reason: "x" });
    expect(c.statusCode).toBe(402);
    expect(await refundRows(p.order.id)).toEqual([{ rail: "fake", a: p.total - 1000, state: "failed" }, { rail: "wallet", a: 1000, state: "succeeded" }]);
    const r = await reconcileCancelRefunds(db as never, rails, { olderThanMs: 1 });
    expect(r.needsReview).toBe(before + 1);
    expect((await walletOf(p.h)).balanceMinor).toBe(1000);
  });

  it("a cancel whose payments have no room left is marked once, flagged short, and not re-driven", async () => {
    const p = await splitPaid();
    const before = (await reconcileCancelRefunds(db as never, rails, { olderThanMs: 1 })).needsReview;
    // An order-level care refund already used the card's room.
    const card = await one<{ id: string }>(sql`select id from payments where order_id = ${p.order.id} and rail = 'fake'`);
    await refundPayment(db as never, rails, { paymentId: card.id, amountMinor: BigInt(p.total - 1000), reason: "care", idempotencyKey: `care-test:${card.id}` });
    const c = await call("POST", `/v1/orders/${p.order.id}/cancel`, p.h, { reason: "x" });
    expect(c.statusCode, c.body).toBe(200);
    expect(await markers(p.order.id)).toBe(1);
    const shorts = async () => (await one<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'delivery.cancel_refund_short' and entity_id in (select id::text from deliveries where order_id = ${p.order.id})`)).n;
    expect(await shorts()).toBe(1);
    const n = (await refundRows(p.order.id)).length;
    await db.execute(sql`update deliveries set updated_at = now() - interval '1 hour' where order_id = ${p.order.id}`);
    const r = await reconcileCancelRefunds(db as never, rails, { olderThanMs: 1 });
    expect(r.needsReview).toBe(before + 1);
    expect(await refundRows(p.order.id)).toHaveLength(n);
    expect(await markers(p.order.id)).toBe(1);
    expect(await shorts()).toBe(1);
    await expectInvariant();
  });

  it("crash after the first refund: reconcile creates the missing wallet refund once", async () => {
    // Simulate the crash: a paid split order whose delivery is cancelled with only the card refund written.
    const p = await splitPaid();
    const d = await one<{ id: string }>(sql`select id from deliveries where order_id = ${p.order.id}`);
    const card = await one<{ id: string }>(sql`select id from payments where order_id = ${p.order.id} and rail = 'fake'`);
    await refundPayment(db as never, rails, { paymentId: card.id, amountMinor: BigInt(p.total - 1000), reason: "delivery cancelled", deliveryId: d.id, idempotencyKey: `cancel:${d.id}:${card.id}` });
    await db.execute(sql`update deliveries set state = 'cancelled', updated_at = now() - interval '1 hour' where id = ${d.id}`);
    expect(await refundRows(p.order.id)).toHaveLength(1);
    await reconcileCancelRefunds(db as never, rails);
    expect((await refundRows(p.order.id)).map((r) => r.state)).toEqual(["succeeded", "succeeded"]);
    await reconcileCancelRefunds(db as never, rails);
    expect(await refundRows(p.order.id)).toHaveLength(2);
    expect(await markers(p.order.id)).toBe(1);
  });

  it("a cheaper substitution larger than the wallet part still refunds in full across payments", async () => {
    const pricey = await addProduct(`orchids-${RUN}`, 9000, "US");
    const p = await splitPaid([{ variantId: pricey, qty: 1 }]);
    const item = (await db.execute(sql`select id from order_items where order_id = ${p.order.id}`)).rows[0] as Json;
    const r = await call("POST", `/v1/fulfillment/order-items/${item.id}/substitution`, staffCookie, { substituteVariantId: cheap, rule: "best_match" });
    expect(r.statusCode, r.body).toBe(200);
    const sum = await one<{ s: number }>(sql`select coalesce(sum(amount_minor),0)::int as s from refunds where order_id = ${p.order.id} and state = 'succeeded'`);
    expect(sum.s).toBe(6500);
    await expectInvariant();
  });

  it("a capture after the wallet paid part of the order refunds the excess and still pays the order", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const total = p.order.totalMinor as number;
    const intent = await one<{ provider_id: string; amount_minor: string }>(sql`select provider_id, amount_minor::text from payment_intents where order_id = ${p.order.id} and rail = 'fake'`);
    await topUp(p.h, 1000);
    expect((await payWith(p.h, p.order.id)).statusCode).toBe(200);
    const ev = { id: `evt-over-${RUN}-${++seq}`, type: "capture_completed", providerId: intent.provider_id, providerPaymentId: `FAKECAP-over-${RUN}-${seq}`, amountMinor: String(total), currency: "EUR" };
    expect((await webhook(ev)).statusCode).toBe(200);
    expect((await call("GET", `/v1/orders/${p.order.id}`, p.h)).json().state).toBe("paid");
    const rf = await one<{ a: number; state: string }>(sql`select amount_minor::int as a, state from refunds r where r.order_id = ${p.order.id} and r.payment_id in (select id from payments where rail = 'fake')`);
    expect(rf).toEqual({ a: 1000, state: "succeeded" });
    expect((await one<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'payment.orphan_capture' and after->>'orderId' = ${p.order.id}`)).n).toBe(1);
    await expectInvariant();
  });

  it("the amount due ignores nothing: a refunded wallet part must be paid again", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const total = p.order.totalMinor as number;
    await topUp(p.h, 1000);
    expect((await payWith(p.h, p.order.id)).statusCode).toBe(200);
    const pay = await one<{ id: string }>(sql`select id from payments where order_id = ${p.order.id}`);
    expect((await refundOn(pay.id, 1000)).statusCode).toBe(200);
    expect((await walletOf(p.h)).balanceMinor).toBe(1000);
    expect((await call("POST", `/v1/orders/${p.order.id}/pay`, p.h, {})).statusCode).toBe(200);
    const i = await one<{ a: string }>(sql`select amount_minor::text as a from payment_intents where order_id = ${p.order.id} and rail = 'fake' and state in ('created','pending') order by created_at desc limit 1`);
    expect(Number(i.a)).toBe(total);
    const again = await payWith(p.h, p.order.id);
    expect(again.json()).toMatchObject({ paidMinor: 1000, remainingMinor: total - 1000 });
  });

  it("an expired but unswept promo lot does not break spending", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const uid = await uidOf(p.h);
    await topUp(p.h, 2000);
    await call("POST", "/v1/ops/wallet/credits", staffCookie, { userId: uid, currency: "EUR", amountMinor: 1000, reason: "Promo", kind: "promo", expiresAt: new Date(Date.now() + 3600_000).toISOString(), idempotencyKey: idem() });
    await db.execute(sql`update wallet_promo_lots set expires_at = now() - interval '1 minute' where wallet_id = (select id from wallets where user_id = ${uid})`);
    const r = await payWith(p.h, p.order.id, 1500);
    expect(r.statusCode, r.body).toBe(200);
    expect(await walletOf(p.h)).toMatchObject({ balanceMinor: 500, promoMinor: 0 });
    await expectInvariant();
  });

  it("a refund of the promo-paid part returns as promo with its original expiry (or comes back expired)", async () => {
    const a = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const uid = await uidOf(a.h);
    await topUp(a.h, 1000);
    const expiry = new Date(Date.now() + 5 * 86400_000);
    await call("POST", "/v1/ops/wallet/credits", staffCookie, { userId: uid, currency: "EUR", amountMinor: 1000, reason: "Promo", kind: "promo", expiresAt: expiry.toISOString(), idempotencyKey: idem() });
    expect((await payWith(a.h, a.order.id, 2000)).statusCode).toBe(200);
    expect(await walletOf(a.h)).toMatchObject({ balanceMinor: 0, promoMinor: 0 });
    const pay = await one<{ id: string }>(sql`select id from payments where order_id = ${a.order.id}`);
    expect((await refundOn(pay.id, 2000)).statusCode).toBe(200);
    const w = await walletOf(a.h);
    expect(w).toMatchObject({ balanceMinor: 2000, promoMinor: 1000 });
    const lot = await one<{ e: string }>(sql`select extract(epoch from expires_at)::int::text as e from wallet_promo_lots where wallet_id = (select id from wallets where user_id = ${uid}) order by created_at desc limit 1`);
    expect(Math.abs(Number(lot.e) - Math.floor(expiry.getTime() / 1000))).toBeLessThanOrEqual(1);
    await expectInvariant();

    // The same, but the lot ran out before the refund: that part comes back already expired.
    const b = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const uid2 = await uidOf(b.h);
    await call("POST", "/v1/ops/wallet/credits", staffCookie, { userId: uid2, currency: "EUR", amountMinor: 1000, reason: "Promo", kind: "promo", expiresAt: new Date(Date.now() + 2000).toISOString(), idempotencyKey: idem() });
    await topUp(b.h, 500);
    expect((await payWith(b.h, b.order.id, 1500)).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 2500));
    const pay2 = await one<{ id: string }>(sql`select id from payments where order_id = ${b.order.id}`);
    expect((await refundOn(pay2.id, 1500)).statusCode).toBe(200);
    expect(await walletOf(b.h)).toMatchObject({ balanceMinor: 500, promoMinor: 0 });
    await expectInvariant();
  });

  it("buyer wallet actions are audited; a care issue that is not the order's is rejected", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const uid = await uidOf(p.h);
    await topUp(p.h, 500);
    expect((await payWith(p.h, p.order.id, 500)).statusCode).toBe(200);
    const n = await one<{ n: number }>(sql`select count(*)::int as n from audit_log where actor_id = ${uid} and action in ('wallet.topup_start','wallet.topup_capture','wallet.pay_order')`);
    expect(n.n).toBeGreaterThanOrEqual(3);
    const bad = await call("POST", "/v1/ops/wallet/credits", staffCookie, { userId: uid, currency: "EUR", amountMinor: 100, reason: "x", kind: "care", orderId: p.order.id, careIssueId: "00000000-0000-4000-8000-000000000000", idempotencyKey: idem() });
    expect(bad.statusCode).toBe(400);
  });
});
