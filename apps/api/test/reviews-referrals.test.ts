import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, auditLog, createDb, deliveryWindows, media, referrals, priceLists, prices, productCountries, productTranslations,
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
import { applyWalletMove } from "../src/wallet/core.js";
import { REFERRAL_REWARD_MINOR, rewardReferralOnDelivery } from "../src/referrals/service.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping reviews/referral tests:", (err as Error).message);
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

describe.skipIf(!available)("reviews and referrals", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let opsAdmin: Record<string, string>;
  let staffCookie: Record<string, string>;
  let usArea: string;
  let usWindow: string;
  let cheap: string; // 2500
  let mediaId: string;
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
      await admin.query(`create database rr_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/rr_${RUN}`;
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
    cheapSlug = `roses-${RUN}`;
    cheap = await addProduct(cheapSlug, 2500, "US");
    const [m] = await db.insert(media).values({ path: `pod/${RUN}.jpg`, mime: "image/jpeg" } as never).returning();
    mediaId = m!.id;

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

  afterAll(async () => {
    await app?.close();
    await close?.();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`drop database if exists rr_${RUN} with (force)`);
      await admin.end();
    }
  });

  const idem = () => `rr-key-${++seq}-${Date.now()}`;

  /** Pays the order and drives its only delivery to delivered (claim, place, ship, POD, delivered). */
  async function deliver(deliveryId: string) {
    const adv = (to: string) => call("POST", `/v1/fulfillment/deliveries/${deliveryId}/advance`, staffCookie, { to });
    expect((await call("POST", `/v1/fulfillment/deliveries/${deliveryId}/claim`, staffCookie)).statusCode).toBe(200);
    expect((await adv("placed_with_vendor")).statusCode).toBe(200);
    expect((await adv("out_for_delivery")).statusCode).toBe(200);
    expect((await call("POST", `/v1/fulfillment/deliveries/${deliveryId}/pod`, staffCookie, { photoMediaId: mediaId, recipientName: "Maryam" })).statusCode).toBe(200);
    expect((await adv("delivered")).statusCode).toBe(200);
  }
  const lines = () => [{ variantId: cheap, qty: 1 }];
  const walletOf = async (email: string, cur = "EUR") => {
    const rows = await db.execute(sql`select w.balance_minor::text as b from wallets w join users u on u.id = w.user_id where lower(u.email) = ${email} and w.currency = ${cur}`);
    return rows.rows.length ? BigInt((rows.rows[0] as Json).b) : 0n;
  };

  describe("reviews", () => {
    it("create, replay, duplicate, not delivered, moderation, public listing", async () => {
      const p = await paidOrder(lines());
      const mine0 = await call("GET", "/v1/reviews/mine", p.h);
      expect(mine0.json().pending).toHaveLength(0);
      const early = await call("POST", "/v1/reviews", p.h, { deliveryId: p.deliveryId, rating: 5, idempotencyKey: idem() });
      expect(early.statusCode).toBe(422);
      expect(early.json().code).toBe("not_delivered");
      await deliver(p.deliveryId);
      const pend = (await call("GET", "/v1/reviews/mine", p.h)).json();
      expect(pend.pending.map((x: Json) => x.deliveryId)).toEqual([p.deliveryId]);

      const key = idem();
      const body = { deliveryId: p.deliveryId, rating: 5, comment: "Fresh and on time", recipientFeedback: "She loved them", idempotencyKey: key };
      const a = await call("POST", "/v1/reviews", p.h, body);
      expect(a.statusCode).toBe(200);
      expect(a.json()).toMatchObject({ replayed: false, review: { state: "pending", rating: 5 } });
      const again = await call("POST", "/v1/reviews", p.h, body);
      expect(again.json()).toMatchObject({ replayed: true, review: { id: a.json().review.id } });
      const other = await call("POST", "/v1/reviews", p.h, { ...body, idempotencyKey: idem() });
      expect(other.statusCode).toBe(409);
      expect((await call("GET", "/v1/reviews/mine", p.h)).json().pending).toHaveLength(0);

      // someone else's delivery is not found; bad rating is rejected
      const stranger = await signIn(`stranger${++seq}@example.com`);
      expect((await call("POST", "/v1/reviews", stranger, { ...body, idempotencyKey: idem() })).statusCode).toBe(404);
      expect((await call("POST", "/v1/reviews", p.h, { ...body, rating: 6, idempotencyKey: idem() })).statusCode).toBe(400);

      // not public until published
      const pub0 = await call("GET", `/v1/products/${cheapSlug}/reviews?country=US`, {});
      expect(pub0.statusCode).toBe(200);
      expect(pub0.json()).toMatchObject({ count: 0, average: null });

      const reader = await tokenHeaders(["reviews:read"]);
      const mod = await tokenHeaders(["reviews:read", "reviews:moderate"]);
      const id = a.json().review.id as string;
      const modBody = { decision: "publish", note: "ok", idempotencyKey: idem() };
      expect((await call("POST", `/v1/admin/reviews/${id}/moderate`, reader, modBody)).statusCode).toBe(403);
      expect((await call("POST", `/v1/admin/reviews/${id}/moderate`, p.h, modBody)).statusCode).toBe(403);
      expect((await call("GET", "/v1/admin/reviews", p.h)).statusCode).toBe(403);
      const listed = await call("GET", "/v1/admin/reviews?state=pending", reader);
      expect(listed.json().reviews.map((r: Json) => r.id)).toContain(id);
      const ok = await call("POST", `/v1/admin/reviews/${id}/moderate`, mod, modBody);
      expect(ok.statusCode).toBe(200);
      expect(ok.json().review).toMatchObject({ state: "published", moderationNote: "ok" });

      const pub = (await call("GET", `/v1/products/${cheapSlug}/reviews?country=US`, {})).json();
      expect(pub).toMatchObject({ count: 1, average: 5 });
      expect(pub.reviews[0]).toMatchObject({ comment: "Fresh and on time", authorName: null });
      expect(JSON.stringify(pub)).not.toContain("example.com");
      // market isolation: the US delivery never shows on another market's shop
      expect((await call("GET", `/v1/products/${cheapSlug}/reviews?country=IR`, {})).json()).toMatchObject({ count: 0, average: null, reviews: [] });
      expect((await call("GET", `/v1/products/${cheapSlug}/reviews`, {})).statusCode).toBe(400);

      const rej = await call("POST", `/v1/admin/reviews/${id}/moderate`, mod, { decision: "reject", idempotencyKey: idem() });
      expect(rej.json().review.state).toBe("rejected");
      expect((await call("GET", `/v1/products/${cheapSlug}/reviews?country=US`, {})).json().count).toBe(0);
      expect((await call("POST", `/v1/admin/reviews/${id}/moderate`, mod, { decision: "bogus", idempotencyKey: idem() })).statusCode).toBe(400);

      const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, id));
      expect(audits.map((x) => x.action).sort()).toEqual(["review.create", "review.moderate", "review.moderate"]);
    }, 60_000);

    it("unknown product slug is 404", async () => {
      expect((await call("GET", "/v1/products/nope-nope/reviews?country=US", {})).statusCode).toBe(404);
    });
  });

  describe("referrals", () => {
    const claim = (h: Record<string, string>, code: string, key = idem()) => call("POST", "/v1/referral/claim", h, { code, idempotencyKey: key });

    it("code is stable, claim guards hold", async () => {
      const email = `ref-a${++seq}@example.com`;
      const a = await signIn(email);
      const c1 = (await call("GET", "/v1/referral", a)).json();
      const c2 = (await call("GET", "/v1/referral", a)).json();
      expect(c1.code).toMatch(/^[A-Z0-9]{8}$/);
      expect(c2.code).toBe(c1.code);
      expect(c1.rewards.find((r: Json) => r.currency === "EUR").amountMinor).toBeGreaterThan(0);

      // self
      expect((await claim(a, c1.code)).json().code).toBe("self_referral");
      // alias of the same mailbox
      const alias = await signIn(email.replace("@", "+x@"));
      expect((await claim(alias, c1.code)).json().code).toBe("self_referral");
      // unknown code
      const b = await signIn(`ref-b${++seq}@example.com`);
      expect((await claim(b, "ZZZZZZZZ")).statusCode).toBe(404);
      // ok, replay, then a second claim
      const key = idem();
      expect((await claim(b, c1.code, key)).json()).toMatchObject({ state: "pending", replayed: false });
      expect((await claim(b, c1.code, key)).json()).toMatchObject({ state: "pending", replayed: true });
      const c3 = (await call("GET", "/v1/referral", b)).json();
      expect((await claim(b, c3.code)).statusCode).toBe(409);
      expect((await call("GET", "/v1/referral", b)).json().referredByAnyone).toBe(true);
      expect((await call("GET", "/v1/referral", a)).json()).toMatchObject({ invited: 1, rewarded: 0 });
      // staff and tokens have no code
      expect((await call("GET", "/v1/referral", staffCookie)).statusCode).toBe(403);
      // a buyer with a paid order cannot claim any more
      const paid = await paidOrder(lines());
      expect((await claim(paid.h, c1.code)).json().code).toBe("not_a_new_customer");
    }, 60_000);

    it("pays the referrer once, on the friend's first delivered order, with a balanced journal", async () => {
      const referrerEmail = `ref-r${++seq}@example.com`;
      const referrer = await signIn(referrerEmail);
      const code = (await call("GET", "/v1/referral", referrer)).json().code as string;
      const o1 = await placeOrder(lines());
      expect((await claim(o1.h, code)).statusCode).toBe(200);
      expect(await walletOf(referrerEmail)).toBe(0n);
      const cap = await call("POST", `/v1/orders/${o1.order.id}/capture`, o1.h, {});
      expect(cap.statusCode).toBe(200);
      // paid but not delivered: no reward yet
      expect(await walletOf(referrerEmail)).toBe(0n);
      const did = (await call("GET", `/v1/orders/${o1.order.id}`, o1.h)).json().deliveries[0].id as string;
      await deliver(did);
      expect(await walletOf(referrerEmail)).toBe(500n);
      const mine = (await call("GET", "/v1/referral", referrer)).json();
      expect(mine).toMatchObject({ invited: 1, rewarded: 1, earned: [{ currency: "EUR", amountMinor: 500 }] });

      const [ref] = await db.select().from(referrals).where(eq(referrals.code, code));
      expect(ref).toMatchObject({ state: "rewarded", rewardMinor: 500n, rewardCurrency: "EUR", rewardOrderId: o1.order.id });
      const j = await db.execute(sql`select count(distinct e.id)::int as n, coalesce(sum(l.debit_minor),0)::text as d, coalesce(sum(l.credit_minor),0)::text as c from journal_entries e join journal_lines l on l.entry_id = e.id where e.posting_key = ${`wallet_tx:${ref!.rewardWalletTxId}:credit`}`);
      expect((j.rows[0] as Json)).toMatchObject({ n: 1, d: "500", c: "500" });
      const wtx = await db.execute(sql`select count(*)::int as n from wallet_transactions where posting_key = ${`referral:${ref!.id}`}`);
      expect((wtx.rows[0] as Json).n).toBe(1);

      // the reward is audited
      const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, ref!.id));
      expect(audits.map((x) => x.action)).toContain("referral.reward");

      // a second delivered order by the friend pays nothing more
      const p2 = await placeOrderFor(o1.h);
      await deliver(p2);
      expect(await walletOf(referrerEmail)).toBe(500n);
    }, 120_000);

    it("a voided referral never pays; scopes enforced", async () => {
      const referrerEmail = `ref-v${++seq}@example.com`;
      const referrer = await signIn(referrerEmail);
      const code = (await call("GET", "/v1/referral", referrer)).json().code as string;
      const o = await placeOrder(lines());
      expect((await claim(o.h, code)).statusCode).toBe(200);
      const [ref] = await db.select().from(referrals).where(eq(referrals.code, code));
      const reader = await tokenHeaders(["referrals:read"]);
      const writer = await tokenHeaders(["referrals:read", "referrals:write"]);
      const vb = { reason: "farmed accounts", idempotencyKey: idem() };
      expect((await call("POST", `/v1/admin/referrals/${ref!.id}/void`, reader, vb)).statusCode).toBe(403);
      expect((await call("GET", "/v1/admin/referrals", o.h)).statusCode).toBe(403);
      expect((await call("GET", "/v1/admin/referrals?state=pending", reader)).json().referrals.map((r: Json) => r.id)).toContain(ref!.id);
      const v = await call("POST", `/v1/admin/referrals/${ref!.id}/void`, writer, vb);
      expect(v.statusCode).toBe(200);
      expect(v.json().referral.state).toBe("void");
      await call("POST", `/v1/orders/${o.order.id}/capture`, o.h, {});
      const did = (await call("GET", `/v1/orders/${o.order.id}`, o.h)).json().deliveries[0].id as string;
      await deliver(did);
      expect(await walletOf(referrerEmail)).toBe(0n);
      expect((await db.select().from(referrals).where(eq(referrals.id, ref!.id)))[0]!.state).toBe("void");
      expect((await call("GET", "/v1/referral", referrer)).json()).toMatchObject({ invited: 0, rewarded: 0 });
    }, 120_000);

    /** A pending referral whose friend has a paid, undelivered order. */
    async function pendingWithPaidFriend(referrerHeaders?: Record<string, string>) {
      const referrerEmail = `ref-x${++seq}@example.com`;
      const referrer = referrerHeaders ?? (await signIn(referrerEmail));
      const code = (await call("GET", "/v1/referral", referrer)).json().code as string;
      const o = await placeOrder(lines());
      expect((await claim(o.h, code)).statusCode).toBe(200);
      expect((await call("POST", `/v1/orders/${o.order.id}/capture`, o.h, {})).statusCode).toBe(200);
      const did = (await call("GET", `/v1/orders/${o.order.id}`, o.h)).json().deliveries[0].id as string;
      const [ref] = await db.select().from(referrals).where(eq(referrals.code, code));
      return { referrerEmail, referrer, o, did, ref: ref! };
    }

    it("concurrent reward attempts pay exactly once, as promo credit that expires", async () => {
      const x = await pendingWithPaidFriend();
      await Promise.all([
        db.transaction((tx) => rewardReferralOnDelivery(tx, x.o.order.id)),
        db.transaction((tx) => rewardReferralOnDelivery(tx, x.o.order.id)),
      ]);
      expect(await walletOf(x.referrerEmail)).toBe(500n);
      const wtx = await db.execute(sql`select kind, count(*) over ()::int as n from wallet_transactions where posting_key = ${`referral:${x.ref.id}`}`);
      expect(wtx.rows).toHaveLength(1);
      expect(wtx.rows[0]).toMatchObject({ kind: "promo_credit", n: 1 });
      const lots = await db.execute(sql`select l.amount_minor::text as a, l.expires_at > now() as future from wallet_promo_lots l join wallets w on w.id = l.wallet_id where w.user_id = ${x.ref.referrerId}`);
      expect(lots.rows).toEqual([{ a: "500", future: true }]);
    }, 120_000);

    it("no reward when the order was refunded before delivery", async () => {
      const x = await pendingWithPaidFriend();
      await db.execute(sql`update orders set state = 'refunded' where id = ${x.o.order.id}`);
      await db.transaction((tx) => rewardReferralOnDelivery(tx, x.o.order.id));
      expect(await walletOf(x.referrerEmail)).toBe(0n);
      expect((await db.select().from(referrals).where(eq(referrals.id, x.ref.id)))[0]!.state).toBe("pending");
    }, 120_000);

    it("voiding a rewarded referral takes the credit back with a balanced reversal", async () => {
      const x = await pendingWithPaidFriend();
      await deliver(x.did);
      expect(await walletOf(x.referrerEmail)).toBe(500n);
      const writer = await tokenHeaders(["referrals:read", "referrals:write"]);
      const v = await call("POST", `/v1/admin/referrals/${x.ref.id}/void`, writer, { reason: "fraud", idempotencyKey: idem() });
      expect(v.statusCode, v.body).toBe(200);
      expect(v.json()).toMatchObject({ clawedBackMinor: 500, referral: { state: "void" } });
      expect(await walletOf(x.referrerEmail)).toBe(0n);
      const wtx = await db.execute(sql`select id from wallet_transactions where posting_key = ${`referral:${x.ref.id}:void`}`);
      expect(wtx.rows).toHaveLength(1);
      const j = await db.execute(sql`select count(distinct e.id)::int as n, coalesce(sum(l.debit_minor),0)::text as d, coalesce(sum(l.credit_minor),0)::text as c from journal_entries e join journal_lines l on l.entry_id = e.id where e.posting_key = ${`wallet_tx:${(wtx.rows[0] as Json).id}:reversal`}`);
      expect(j.rows[0]).toMatchObject({ n: 1, d: "500", c: "500" });
      const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, x.ref.id));
      expect(audits.map((a) => a.action)).toContain("referral.void");
      // voiding again changes nothing
      const again = await call("POST", `/v1/admin/referrals/${x.ref.id}/void`, writer, { reason: "fraud", idempotencyKey: idem() });
      expect(again.statusCode).toBe(200);
      expect(await walletOf(x.referrerEmail)).toBe(0n);
    }, 120_000);

    it("eligibility uses the refund sum, not just the order state", async () => {
      const x = await pendingWithPaidFriend();
      await db.execute(sql`insert into refunds (payment_id, order_id, rail, state, amount_minor, currency, reason, idempotency_key)
        select p.id, p.order_id, p.rail, 'succeeded', o.total_minor, o.currency, 'test', ${`rr-refund-${x.ref.id}`} from payments p join orders o on o.id = p.order_id where p.order_id = ${x.o.order.id} limit 1`);
      await db.transaction((tx) => rewardReferralOnDelivery(tx, x.o.order.id));
      expect(await walletOf(x.referrerEmail)).toBe(0n);
      expect((await db.select().from(referrals).where(eq(referrals.id, x.ref.id)))[0]!.state).toBe("pending");
    }, 120_000);

    it("an order smaller than the reward does not pay it", async () => {
      const x = await pendingWithPaidFriend();
      await db.execute(sql`update orders set discount_minor = subtotal_minor + delivery_fee_minor - 100, total_minor = 100 where id = ${x.o.order.id}`);
      await db.transaction((tx) => rewardReferralOnDelivery(tx, x.o.order.id));
      expect(await walletOf(x.referrerEmail)).toBe(0n);
      expect((await db.select().from(referrals).where(eq(referrals.id, x.ref.id)))[0]!.state).toBe("pending");
    }, 120_000);

    it("void takes back only what is left of the reward's own lot, never topped-up cash", async () => {
      const x = await pendingWithPaidFriend();
      await deliver(x.did);
      await db.transaction(async (tx) => {
        await applyWalletMove(tx, { userId: x.ref.referrerId, currency: "EUR", kind: "spend", amountMinor: -300n, postingKey: `rr-spend-${x.ref.id}` });
        await applyWalletMove(tx, { userId: x.ref.referrerId, currency: "EUR", kind: "topup", amountMinor: 1000n, postingKey: `rr-topup-${x.ref.id}` });
      });
      expect(await walletOf(x.referrerEmail)).toBe(1200n);
      const writer = await tokenHeaders(["referrals:read", "referrals:write"]);
      const v = await call("POST", `/v1/admin/referrals/${x.ref.id}/void`, writer, { reason: "fraud", idempotencyKey: idem() });
      expect(v.statusCode, v.body).toBe(200);
      expect(v.json().clawedBackMinor).toBe(200);
      expect(await walletOf(x.referrerEmail)).toBe(1000n); // the cash stays
      const again = await call("POST", `/v1/admin/referrals/${x.ref.id}/void`, writer, { reason: "fraud", idempotencyKey: idem() });
      expect(again.statusCode).toBe(200);
      expect(await walletOf(x.referrerEmail)).toBe(1000n);
    }, 120_000);

    it("void after the reward lot expired takes nothing more", async () => {
      const x = await pendingWithPaidFriend();
      await deliver(x.did);
      await db.execute(sql`update wallet_promo_lots set expires_at = now() - interval '1 hour' where wallet_id in (select id from wallets where user_id = ${x.ref.referrerId})`);
      const writer = await tokenHeaders(["referrals:read", "referrals:write"]);
      const v = await call("POST", `/v1/admin/referrals/${x.ref.id}/void`, writer, { reason: "fraud", idempotencyKey: idem() });
      expect(v.statusCode, v.body).toBe(200);
      expect(v.json().clawedBackMinor).toBe(0);
      expect(await walletOf(x.referrerEmail)).toBe(0n); // swept once by expiry, not reversed again
      const rev = await db.execute(sql`select count(*)::int as n from wallet_transactions where posting_key = ${`referral:${x.ref.id}:void`}`);
      expect((rev.rows[0] as Json).n).toBe(0);
    }, 120_000);

    it("refuses the reward when the friend ships to the referrer's own address, and closes the referral", async () => {
      const own = await paidOrder(lines());
      const x = await pendingWithPaidFriend(own.h);
      await deliver(x.did);
      const [ref] = await db.select().from(referrals).where(eq(referrals.id, x.ref.id));
      expect(ref!.state).toBe("void");
      const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, x.ref.id));
      expect(audits.map((a) => a.action)).toContain("referral.reward_refused");
    }, 120_000);

    it("closes the referral when the first paid order is in a currency with no reward", async () => {
      const x = await pendingWithPaidFriend();
      const usd = REFERRAL_REWARD_MINOR.EUR!;
      delete REFERRAL_REWARD_MINOR.EUR; // simulate a market with no configured reward
      try {
        await db.transaction((tx) => rewardReferralOnDelivery(tx, x.o.order.id));
      } finally {
        REFERRAL_REWARD_MINOR.EUR = usd;
      }
      expect((await db.select().from(referrals).where(eq(referrals.id, x.ref.id)))[0]!.state).toBe("void");
      expect(await walletOf(x.referrerEmail)).toBe(0n);
    }, 120_000);
  });

  /** Another paid order for an existing buyer; returns its delivery id. */
  async function placeOrderFor(h: Record<string, string>): Promise<string> {
    const rid = (await call("POST", "/v1/recipients", h, { name: "Maryam Rezaei", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    const added = await call("POST", "/v1/cart/deliveries", h, { recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), windowId: usWindow });
    await fill(h, added.json().deliveries[0].id, lines());
    const quote = (await call("POST", "/v1/checkout/quote", h, {})).json() as Json;
    const o = (await call("POST", "/v1/orders", h, { quoteId: quote.quoteId, idempotencyKey: idem() })).json().order as Json;
    expect((await call("POST", `/v1/orders/${o.id}/capture`, h, {})).statusCode).toBe(200);
    return ((await call("GET", `/v1/orders/${o.id}`, h)).json() as Json).deliveries[0].id as string;
  }
});
