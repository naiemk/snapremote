import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, createDb, cryptoInvoices, deliveryWindows, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations,
} from "@snapremote/db";
import { createHmac } from "node:crypto";
import { signBody } from "../src/payments/crypto-client.js";
import { eq, sql } from "drizzle-orm";

process.env.CARE_EVIDENCE_HOSTS = "api.example.test";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { CryptoRail } from "../src/payments/crypto.js";
import { FakeChainProvider } from "../src/payments/crypto-fake.js";
import { pollOpenInvoices, syncInvoice } from "../src/payments/crypto-settle.js";
import { evaluateAlerts } from "../src/alerts/engine.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";
const FAKE_CHAIN_WEBHOOK_SECRET = "test-chain-webhook-secret-0123456789";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping crypto tests:", (err as Error).message);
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

describe.skipIf(!available)("crypto rail", () => {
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
  let chain: FakeChainProvider;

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
    const o = await call("POST", "/v1/orders", b.h, { quoteId: quote.quoteId, idempotencyKey: key, rail: "crypto" });
    expect(o.statusCode).toBe(200);
    return { ...b, quote, key, order: o.json().order as Json, payment: o.json().payment as Json };
  }
  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      // A fresh database per run, so the suite can be re-run against the same server.
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database cry_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/cry_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    fake = new FakeRail({ webhookSecret: "fake-secret" });
    chain = new FakeChainProvider({ webhookSecret: FAKE_CHAIN_WEBHOOK_SECRET });
    rails = new Rails([fake, new CryptoRail(chain, { webhookSecret: FAKE_CHAIN_WEBHOOK_SECRET, fake: true })], "fake");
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
      await admin.query(`drop database if exists cry_${RUN} with (force)`);
      await admin.end();
    }
  });

  const idem = () => `wal-key-${++seq}-${Date.now()}`;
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


  const cwebhook = (providerId: string, secret?: string, eventId?: string) => {
    const w = chain.webhookFor(providerId, secret, eventId);
    return app.inject({ method: "POST", url: "/v1/webhooks/crypto", headers: w.headers, payload: w.body });
  };
  const invoiceOf = async (orderId: string) => one<{ provider_id: string; state: string; credited_minor: string; id: string }>(sql`select c.* from crypto_invoices c join payment_intents i on i.id = c.intent_id where i.order_id = ${orderId} order by c.created_at desc limit 1`);
  const orderState = async (h: Record<string, string>, id: string) => (await call("GET", `/v1/orders/${id}`, h)).json().state as string;
  const paymentCount = async (orderId: string) => Number((await one<{ n: string }>(sql`select count(*)::text as n from payments where order_id = ${orderId}`)).n);
  const alertsFor = async (invId: string) => (await one<{ n: string }>(sql`select count(*)::text as n from alerts where entity_id = ${invId} and rule = 'crypto_payment_anomaly'`)).n;
  async function expectBalanced() {
    const r = await db.execute(sql`select currency, sum(debit_minor) = sum(credit_minor) as ok from journal_lines group by currency`);
    for (const row of r.rows as Json[]) expect(row.ok).toBe(true);
  }

  it("exact payment captures once across webhook replays and the poll", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    expect(p.payment.approvalUrl).toContain("/pay/crypto/");
    const inv = await invoiceOf(p.order.id);
    expect(inv.state).toBe("open");
    chain.payExact(inv.provider_id);
    expect((await cwebhook(inv.provider_id)).statusCode).toBe(200);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect((await cwebhook(inv.provider_id)).statusCode).toBe(200);
    await pollOpenInvoices(db, rails);
    expect(await paymentCount(p.order.id)).toBe(1);
    expect((await invoiceOf(p.order.id)).state).toBe("paid");
    await expectBalanced();
  });

  it("rejects a webhook with a bad signature", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payExact(inv.provider_id);
    expect((await cwebhook(inv.provider_id, "wrong-secret")).statusCode).toBe(401);
    expect(await orderState(p.h, p.order.id)).not.toBe("paid");
  });

  it("the poll catches a missed webhook", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payExact(inv.provider_id);
    const r = await pollOpenInvoices(db, rails);
    expect(r.changed).toBeGreaterThan(0);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
  });

  it("concurrent webhook + poll produce one capture", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payExact(inv.provider_id);
    await Promise.all([cwebhook(inv.provider_id), pollOpenInvoices(db, rails), cwebhook(inv.provider_id, undefined, "evt_other"), pollOpenInvoices(db, rails)]);
    expect(await paymentCount(p.order.id)).toBe(1);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    await expectBalanced();
  });

  it("underpayment goes to the wallet as cash, the order stays unpaid, and an alert is raised", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    expect(await orderState(p.h, p.order.id)).not.toBe("paid");
    expect(await paymentCount(p.order.id)).toBe(0);
    const w = await walletOf(p.h);
    expect(w.balanceMinor).toBe((p.order.totalMinor as number) - 100);
    expect(w.promoMinor).toBe(0);
    await cwebhook(inv.provider_id); // replay credits nothing more
    expect((await walletOf(p.h)).balanceMinor).toBe((p.order.totalMinor as number) - 100);
    await evaluateAlerts(db, { force: true });
    expect(await alertsFor(inv.id)).toBe("1");
    await expectInvariant();
    await expectBalanced();
  });

  it("overpayment captures the order, puts the excess in the wallet and alerts", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payOver(inv.provider_id, 150n);
    await cwebhook(inv.provider_id);
    await cwebhook(inv.provider_id);
    await pollOpenInvoices(db, rails);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect(await paymentCount(p.order.id)).toBe(1);
    expect((await walletOf(p.h)).balanceMinor).toBe(150);
    await evaluateAlerts(db, { force: true });
    expect(await alertsFor(inv.id)).toBe("1");
    await expectInvariant();
    await expectBalanced();
  });

  it("an expired invoice expires the intent; a late payment goes to the wallet with an alert", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.expire(inv.provider_id);
    await cwebhook(inv.provider_id);
    expect((await invoiceOf(p.order.id)).state).toBe("expired");
    const intent = await one<{ state: string }>(sql`select state from payment_intents where order_id = ${p.order.id} order by created_at desc limit 1`);
    expect(intent.state).toBe("expired");
    chain.pay(inv.provider_id, BigInt(p.order.totalMinor), new Date(Date.now() + 60_000));
    await cwebhook(inv.provider_id);
    await cwebhook(inv.provider_id);
    expect(await orderState(p.h, p.order.id)).not.toBe("paid");
    expect((await walletOf(p.h)).balanceMinor).toBe(p.order.totalMinor);
    await evaluateAlerts(db, { force: true });
    expect(await alertsFor(inv.id)).toBe("1");
    await expectInvariant();
    await expectBalanced();
  });

  it("the card kill switch hides card rails, is audited, and non-admins get 403; crypto stays", async () => {
    const ops = await staffSession(`cryops${RUN}@example.com`, ["ops"]);
    const body = { enabled: true, reason: "Processor outage" };
    expect((await call("PUT", "/v1/admin/payment-rails/card-kill-switch", ops, body)).statusCode).toBe(403);
    const on = await call("PUT", "/v1/admin/payment-rails/card-kill-switch", staffCookie, body);
    expect(on.statusCode).toBe(200);
    const buyer = await signIn(`cryb${++seq}@example.com`);
    const rl = (await call("GET", "/v1/payment-rails?country=US", buyer)).json();
    expect(rl.cardRailsHidden).toBe(true);
    expect(rl.rails).not.toContain("paypal");
    expect(rl.rails).not.toContain("fake");
    expect(rl.rails).toEqual(expect.arrayContaining(["crypto", "wallet"]));
    // a card payment cannot be started either
    const q = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const card = await call("POST", `/v1/orders/${q.order.id}/pay`, q.h, { rail: "fake" });
    expect(card.statusCode).toBe(409);
    const audit = await one<{ n: string }>(sql`select count(*)::text as n from audit_log where action = 'payments.card_kill_switch'`);
    expect(Number(audit.n)).toBe(1);
    expect((await call("PUT", "/v1/admin/payment-rails/card-kill-switch", staffCookie, { enabled: false, reason: "Resolved" })).statusCode).toBe(200);
    const off = (await call("GET", "/v1/payment-rails?country=US", buyer)).json();
    expect(off.cardRailsHidden).toBe(false);
    // the test process runs the fake rail in place of paypal, so checkout still offers a card button
    expect(off.rails).toContain("fake");
  });

  it("a crypto-paid order is refunded to the wallet, journaled, with the invariant intact", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payExact(inv.provider_id);
    await cwebhook(inv.provider_id);
    const pay = await one<{ id: string; rail: string }>(sql`select id, rail from payments where order_id = ${p.order.id}`);
    expect(pay.rail).toBe("crypto");
    const staff = await tokenHeaders(["payments:read", "payments:refund"]);
    const rf = await call("POST", `/v1/payments/${pay.id}/refunds`, staff, { amountMinor: 1000, reason: "Wilted", idempotencyKey: idem() });
    expect(rf.statusCode).toBe(200);
    expect(rf.json().refund.state).toBe("succeeded");
    expect((await walletOf(p.h)).balanceMinor).toBe(1000);
    await expectInvariant();
    await expectBalanced();
  });

  it("a crypto wallet top-up credits the wallet once and the simulate action works only on the fake provider", async () => {
    const buyer = await signIn(`cryt${++seq}@example.com`);
    const s = await call("POST", "/v1/wallet/topups", buyer, { amountMinor: 5000, currency: "EUR", rail: "crypto", idempotencyKey: idem() });
    expect(s.statusCode).toBe(200);
    expect(s.json().approvalUrl).toContain("/pay/crypto/");
    const pid = (s.json().approvalUrl as string).split("/").pop()!;
    const sim = await call("POST", `/v1/crypto-invoices/${pid}/simulate`, buyer, { scenario: "exact" });
    expect(sim.statusCode).toBe(200);
    expect(sim.json().simulatable).toBe(true);
    await cwebhook(pid);
    expect((await walletOf(buyer)).balanceMinor).toBe(5000);
    const stranger = await signIn(`cryx${++seq}@example.com`);
    expect((await call("GET", `/v1/crypto-invoices/${pid}`, stranger)).statusCode).toBe(404);
    await expectInvariant();
    await expectBalanced();
  });

  it("the provider cannot set our amount: createIntent rejects a different amount or currency", async () => {
    const mk = (over: Partial<{ amountMinor: bigint; currency: string }>) => {
      const p = new FakeChainProvider({ webhookSecret: FAKE_CHAIN_WEBHOOK_SECRET });
      const orig = p.createInvoice.bind(p);
      p.createInvoice = async (i) => {
        const inv = await orig(i);
        inv.amount = { ...inv.amount, ...over } as typeof inv.amount;
        return inv;
      };
      return new CryptoRail(p, { webhookSecret: FAKE_CHAIN_WEBHOOK_SECRET, fake: true });
    };
    const req = { amount: { amountMinor: 5000n, currency: "EUR" }, reference: "SR-X", requestId: `mm-${++seq}`, expiresAt: new Date(Date.now() + 3600_000) } as never;
    await expect(mk({ amountMinor: 1n }).createIntent(req)).rejects.toThrow();
    await expect(mk({ currency: "USD" }).createIntent(req)).rejects.toThrow();
  });

  it("a webhook with a different currency is not applied", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payExact(inv.provider_id);
    const w = chain.webhookFor(inv.provider_id);
    const body = JSON.stringify({ ...JSON.parse(w.body), id: `evt_cur_${++seq}`, currency: "USD" });
    const r = await app.inject({ method: "POST", url: "/v1/webhooks/crypto", headers: { ...w.headers, "x-crypto-signature": signBody(FAKE_CHAIN_WEBHOOK_SECRET, body) }, payload: body });
    expect(r.statusCode).toBeLessThan(500);
    expect(await orderState(p.h, p.order.id)).not.toBe("paid");
    expect(await paymentCount(p.order.id)).toBe(0);
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
  });

  it("a huge overpayment is held for review: nothing beyond the invoice is credited, and an alert is raised", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payOver(inv.provider_id, BigInt(p.order.totalMinor) * 5n);
    await cwebhook(inv.provider_id);
    await cwebhook(inv.provider_id);
    await pollOpenInvoices(db, rails);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    const row = await one<{ anomaly: string }>(sql`select anomaly from crypto_invoices where id = ${inv.id}`);
    expect(row.anomaly).toBe("needs_review");
    await evaluateAlerts(db, { force: true });
    expect(await alertsFor(inv.id)).toBe("1");
    await expectInvariant();
    await expectBalanced();
  });

  it("a payment made before expiry but confirmed after still captures the order", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    const before = new Date(Date.now() - 5_000);
    chain.pay(inv.provider_id, BigInt(p.order.totalMinor), before);
    chain.expire(inv.provider_id); // the window closed after the payment, before we saw the confirmation
    await cwebhook(inv.provider_id);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    await expectInvariant();
    await expectBalanced();
  });

  it("concurrent kill-switch and country PUTs do not revert each other", async () => {
    const [a, b] = await Promise.all([
      call("PUT", "/v1/admin/payment-rails/card-kill-switch", staffCookie, { enabled: true, reason: "Concurrent test" }),
      call("PUT", "/v1/admin/payment-rails/countries/SE", staffCookie, { rails: ["crypto"], reason: "Concurrent test" }),
    ]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const row = await one<{ value: { cardKillSwitch: { enabled: boolean }; countries: Record<string, string[]> } }>(sql`select value from settings where key = 'payments.rails'`);
    expect(row.value.cardKillSwitch.enabled).toBe(true);
    expect(row.value.countries.SE).toEqual(["crypto"]);
    expect((await call("PUT", "/v1/admin/payment-rails/card-kill-switch", staffCookie, { enabled: false, reason: "Concurrent done" })).statusCode).toBe(200);
  });

  it("a rail disabled for the country is refused for orders and top-ups", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const buyer = await signIn(`cryc${++seq}@example.com`);
    const rid = (await call("POST", "/v1/recipients", buyer, { name: "Maryam Rezaei", countryCode: "US", phone: "+12025550123" })).json().id as string;
    expect((await call("POST", `/v1/recipients/${rid}/addresses`, buyer, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } })).statusCode).toBe(200);
    const set = (rails: string[]) => call("PUT", "/v1/admin/payment-rails/countries/US", staffCookie, { rails, reason: "Country test" });
    expect((await set(["wallet"])).statusCode).toBe(200);
    try {
      const pay = await call("POST", `/v1/orders/${p.order.id}/pay`, p.h, { rail: "crypto" });
      expect(pay.statusCode).toBeGreaterThanOrEqual(400);
      expect(pay.statusCode).toBeLessThan(500);
      const top = await call("POST", "/v1/wallet/topups", buyer, { amountMinor: 5000, currency: "EUR", rail: "crypto", idempotencyKey: idem() });
      expect(top.statusCode).toBeGreaterThanOrEqual(400);
      expect(top.statusCode).toBeLessThan(500);
    } finally {
      expect((await set(["paypal", "crypto", "wallet"])).statusCode).toBe(200);
    }
  });

  it("underpaid then the shortfall paid: the wallet auto-pays the order, once, with balanced books", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    expect(await orderState(p.h, p.order.id)).not.toBe("paid");
    chain.pay(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    await cwebhook(inv.provider_id);
    await pollOpenInvoices(db, rails);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    await expectInvariant();
    await expectBalanced();
  });

  it("a stranger gets 404 on someone else's order invoice", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    const stranger = await signIn(`cryy${++seq}@example.com`);
    expect((await call("GET", `/v1/crypto-invoices/${inv.provider_id}`, stranger)).statusCode).toBe(404);
    expect((await call("GET", `/v1/crypto-invoices/${inv.provider_id}`, p.h)).statusCode).toBe(200);
  });

  it("a wallet part-payment expires the old crypto invoice; a new crypto intent covers the rest", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const old = await invoiceOf(p.order.id);
    const s = await call("POST", "/v1/wallet/topups", p.h, { amountMinor: 1000, currency: "EUR", rail: "crypto", idempotencyKey: idem() });
    expect(s.statusCode).toBe(200);
    const tpid = (s.json().approvalUrl as string).split("/").pop()!;
    chain.payExact(tpid);
    await cwebhook(tpid);
    expect((await walletOf(p.h)).balanceMinor).toBe(1000);
    const w = await call("POST", `/v1/orders/${p.order.id}/pay-with-wallet`, p.h, { amountMinor: 1000, idempotencyKey: idem() });
    expect(w.statusCode).toBe(200);
    expect(w.json().remainingMinor).toBe((p.order.totalMinor as number) - 1000);
    expect((await one<{ state: string }>(sql`select state from crypto_invoices where id = ${old.id}`)).state).toBe("expired");
    const again = await call("POST", `/v1/orders/${p.order.id}/pay`, p.h, { rail: "crypto" });
    expect(again.statusCode).toBe(200);
    const fresh = await invoiceOf(p.order.id);
    expect(fresh.id).not.toBe(old.id);
    const amt = await one<{ amount_minor: string }>(sql`select amount_minor::text from crypto_invoices where id = ${fresh.id}`);
    expect(Number(amt.amount_minor)).toBe((p.order.totalMinor as number) - 1000);
    chain.payExact(fresh.provider_id);
    await cwebhook(fresh.provider_id);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    await expectInvariant();
    await expectBalanced();
  });

  const gets = () => chain.calls.filter((c) => c.op === "get").length;

  it("shortfall for an order that can no longer take it: terminal credited_to_wallet, no payment, a later top-up is not consumed", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    await db.execute(sql`update orders set state = 'cancelled' where id = ${p.order.id}`);
    chain.pay(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    const row = await one<{ state: string; anomaly: string | null }>(sql`select state, anomaly from crypto_invoices where id = ${inv.id}`);
    expect(row.anomaly).toBe("credited_to_wallet");
    expect(await paymentCount(p.order.id)).toBe(0);
    expect((await walletOf(p.h)).balanceMinor).toBe(p.order.totalMinor);
    // The buyer's next top-up stays in the wallet: the old order never takes it, however often the invoice is polled.
    const s = await call("POST", "/v1/wallet/topups", p.h, { amountMinor: 1000, currency: "EUR", rail: "crypto", idempotencyKey: idem() });
    const tpid = (s.json().approvalUrl as string).split("/").pop()!;
    chain.payExact(tpid);
    await cwebhook(tpid);
    await pollOpenInvoices(db, rails);
    await cwebhook(inv.provider_id);
    expect(await paymentCount(p.order.id)).toBe(0);
    expect((await walletOf(p.h)).balanceMinor).toBe((p.order.totalMinor as number) + 1000);
    await evaluateAlerts(db, { force: true });
    expect(await alertsFor(inv.id)).toBe("1");
    await expectInvariant();
    await expectBalanced();
  });

  it("a shortfall_pending invoice older than 14 days still alerts and is not polled after 24 hours", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    await db.execute(sql`update crypto_invoices set anomaly = 'shortfall_pending', anomaly_minor = amount_minor, state = 'underpaid', updated_at = now() - interval '20 days', expires_at = now() - interval '3 days' where id = ${inv.id}`);
    await evaluateAlerts(db, { force: true });
    expect(await alertsFor(inv.id)).toBe("1");
    await db.execute(sql`update crypto_invoices set last_checked_at = null where id = ${inv.id}`);
    const n = gets();
    await pollOpenInvoices(db, rails);
    expect(chain.calls.filter((c) => c.op === "get").slice(n).some((c) => c.input === inv.provider_id)).toBe(false);
  });

  it("underpaid then an over-cap overpayment: the order is paid from the wallet and only the excess is held", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    chain.pay(inv.provider_id, BigInt(p.order.totalMinor) * 5n);
    await cwebhook(inv.provider_id);
    await pollOpenInvoices(db, rails);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect(await paymentCount(p.order.id)).toBe(1);
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    const row = await one<{ anomaly: string; anomaly_minor: string }>(sql`select anomaly, anomaly_minor::text from crypto_invoices where id = ${inv.id}`);
    expect(row.anomaly).toBe("needs_review");
    expect(row.anomaly_minor).toBe((BigInt(p.order.totalMinor) * 5n - 100n).toString());
    await expectInvariant();
    await expectBalanced();
  });

  it("underpaid, order cancelled, then an over-cap payment: the shortfall stays in the wallet and the held excess is flagged for review", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    await db.execute(sql`update orders set state = 'cancelled' where id = ${p.order.id}`);
    chain.pay(inv.provider_id, BigInt(p.order.totalMinor) * 5n);
    await cwebhook(inv.provider_id);
    await pollOpenInvoices(db, rails);
    const row = await one<{ anomaly: string; anomaly_minor: string }>(sql`select anomaly, anomaly_minor::text from crypto_invoices where id = ${inv.id}`);
    expect(row.anomaly).toBe("needs_review");
    expect(await paymentCount(p.order.id)).toBe(0);
    // Credited: up to the invoice amount (received 5x total at cap, nothing beyond the cap factor).
    const credited = (await one<{ c: string; r: string }>(sql`select credited_minor::text c, received_minor::text r from crypto_invoices where id = ${inv.id}`));
    expect((await walletOf(p.h)).balanceMinor).toBe(Number(credited.c));
    expect(BigInt(row.anomaly_minor)).toBe(BigInt(credited.r) - BigInt(credited.c));
    await evaluateAlerts(db, { force: true });
    expect(await alertsFor(inv.id)).toBe("1");
    await expectInvariant();
    await expectBalanced();
  });

  it("two concurrent shortfall payments pay the order once and clear the anomaly", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    chain.pay(inv.provider_id, 100n);
    const [row] = (await db.select().from(cryptoInvoices).where(eq(cryptoInvoices.id, inv.id)));
    await Promise.all([syncInvoice(db, rails, row!), syncInvoice(db, rails, row!), cwebhook(inv.provider_id)]);
    await pollOpenInvoices(db, rails);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect(await paymentCount(p.order.id)).toBe(1);
    const r = await one<{ anomaly: string | null }>(sql`select anomaly from crypto_invoices where id = ${inv.id}`);
    expect(r.anomaly).toBeNull();
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    await expectInvariant();
    await expectBalanced();
  });

  it("a non-ApiError wallet-pay failure is retried: the order is paid once afterwards", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    await cwebhook(inv.provider_id);
    await db.execute(sql`create or replace function srt_fail_wallet() returns trigger as $$ begin if new.rail = 'wallet' then raise exception 'boom'; end if; return new; end $$ language plpgsql`);
    await db.execute(sql`create trigger srt_fail_wallet before insert on payment_intents for each row execute function srt_fail_wallet()`);
    try {
      chain.pay(inv.provider_id, 100n);
      await cwebhook(inv.provider_id);
    } finally {
      await db.execute(sql`drop trigger srt_fail_wallet on payment_intents`);
    }
    expect(await orderState(p.h, p.order.id)).not.toBe("paid");
    expect((await one<{ anomaly: string }>(sql`select anomaly from crypto_invoices where id = ${inv.id}`)).anomaly).toBe("shortfall_pending");
    await pollOpenInvoices(db, rails);
    await pollOpenInvoices(db, rails);
    expect(await orderState(p.h, p.order.id)).toBe("paid");
    expect(await paymentCount(p.order.id)).toBe(1);
    expect((await walletOf(p.h)).balanceMinor).toBe(0);
    await expectInvariant();
    await expectBalanced();
  });

  it("a webhook without a currency is applied with the provider's figures, not the webhook's", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    chain.payUnder(inv.provider_id, 100n);
    const w = chain.webhookFor(inv.provider_id);
    const rest = JSON.parse(w.body) as Record<string, unknown>;
    delete rest.currency;
    const body = JSON.stringify({ ...rest, id: `evt_nocur_${++seq}`, receivedMinor: String(p.order.totalMinor) });
    const r = await app.inject({ method: "POST", url: "/v1/webhooks/crypto", headers: { ...w.headers, "x-crypto-signature": signBody(FAKE_CHAIN_WEBHOOK_SECRET, body) }, payload: body });
    expect(r.statusCode).toBeLessThan(500);
    expect(await orderState(p.h, p.order.id)).not.toBe("paid");
    expect(await paymentCount(p.order.id)).toBe(0);
    expect((await walletOf(p.h)).balanceMinor).toBe((p.order.totalMinor as number) - 100);
    await expectInvariant();
    await expectBalanced();
  });

  it("expired with nothing received, then a webhook: paid before the cut captures, paid after goes to the wallet as late", async () => {
    for (const late of [false, true]) {
      const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
      const inv = await invoiceOf(p.order.id);
      chain.expire(inv.provider_id);
      await pollOpenInvoices(db, rails);
      expect((await invoiceOf(p.order.id)).state).toBe("expired");
      chain.pay(inv.provider_id, BigInt(p.order.totalMinor), new Date(Date.now() + (late ? 60_000 : -60_000)));
      await cwebhook(inv.provider_id);
      if (late) {
        expect(await orderState(p.h, p.order.id)).not.toBe("paid");
        expect((await walletOf(p.h)).balanceMinor).toBe(p.order.totalMinor);
        expect((await one<{ anomaly: string }>(sql`select anomaly from crypto_invoices where id = ${inv.id}`)).anomaly).toBe("late");
      } else {
        expect(await orderState(p.h, p.order.id)).toBe("paid");
        expect(await paymentCount(p.order.id)).toBe(1);
      }
      await expectInvariant();
      await expectBalanced();
    }
  });

  it("the poll checks never-checked invoices first, and a currency mismatch still stamps lastCheckedAt", async () => {
    await pollOpenInvoices(db, rails);
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    const n = gets();
    await pollOpenInvoices(db, rails, { limit: 1 });
    expect(gets() - n).toBe(1);
    expect(chain.calls.filter((c) => c.op === "get").at(-1)!.input).toBe(inv.provider_id);
    expect((await one<{ c: string | null }>(sql`select last_checked_at as c from crypto_invoices where id = ${inv.id}`)).c).not.toBeNull();
    await db.execute(sql`update crypto_invoices set last_checked_at = null where id = ${inv.id}`);
    const w = chain.webhookFor(inv.provider_id);
    const body = JSON.stringify({ ...JSON.parse(w.body), id: `evt_cur2_${++seq}`, currency: "EUR" });
    await app.inject({ method: "POST", url: "/v1/webhooks/crypto", headers: { ...w.headers, "x-crypto-signature": signBody(FAKE_CHAIN_WEBHOOK_SECRET, body) }, payload: body });
    expect((await one<{ c: string | null }>(sql`select last_checked_at as c from crypto_invoices where id = ${inv.id}`)).c).not.toBeNull();
  });

  it("a status read re-syncs with the provider at most every 15 seconds", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const inv = await invoiceOf(p.order.id);
    await db.execute(sql`update crypto_invoices set last_checked_at = null where id = ${inv.id}`);
    const n = gets();
    expect((await call("GET", `/v1/crypto-invoices/${inv.provider_id}`, p.h)).statusCode).toBe(200);
    expect(gets() - n).toBe(1);
    expect((await call("GET", `/v1/crypto-invoices/${inv.provider_id}`, p.h)).statusCode).toBe(200);
    expect(gets() - n).toBe(1);
    await db.execute(sql`update crypto_invoices set last_checked_at = now() - interval '20 seconds' where id = ${inv.id}`);
    expect((await call("GET", `/v1/crypto-invoices/${inv.provider_id}`, p.h)).statusCode).toBe(200);
    expect(gets() - n).toBe(2);
  });

  it("a wallet part-payment cuts the old crypto invoice's expiry", async () => {
    const p = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const old = await invoiceOf(p.order.id);
    const s = await call("POST", "/v1/wallet/topups", p.h, { amountMinor: 1000, currency: "EUR", rail: "crypto", idempotencyKey: idem() });
    const tpid = (s.json().approvalUrl as string).split("/").pop()!;
    chain.payExact(tpid);
    await cwebhook(tpid);
    expect((await call("POST", `/v1/orders/${p.order.id}/pay-with-wallet`, p.h, { amountMinor: 1000, idempotencyKey: idem() })).statusCode).toBe(200);
    const r = await one<{ cut: boolean }>(sql`select expires_at <= now() as cut from crypto_invoices where id = ${old.id}`);
    expect(r.cut).toBe(true);
  });
});
