import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  accountDeletionRequests, auditLog, careIssues, careMessages, createDb, cryptoInvoices, deliveries, disputes, notificationsOutbox,
  orders, paymentIntents, payments, recipients, addresses, reviews, sessions, users, walletTopups, wallets, runMigrations, verifications,
} from "@snapremote/db";
import { createHmac } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { assertAccountLive } from "../src/account/guard.js";
import { seedBootstrapAdmin } from "../src/seed.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping account tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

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
const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("account self-service and data rights", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let staff: Record<string, string>;
  const RUN = Date.now().toString(36);
  let seq = 0;

  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  async function signIn(email: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}` })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    return { cookie: ok.cookies.map((c) => `${c.name}=${c.value}`).join("; "), id: ok.json().user.id as string };
  }
  async function buyer() {
    const email = `acct${RUN}${++seq}@example.com`;
    const s = await signIn(email);
    return { email, h: { cookie: s.cookie }, id: s.id };
  }

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database acct_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/acct_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, devMailbox: true, rateLimit: false });
    // A real admin (password + TOTP) session processes the requests.
    const pw = "correct-horse-battery";
    expect(await seedBootstrapAdmin(db, `admin-${RUN}@example.com`, pw)).toBe("created");
    adminCookie = await totpSession(`admin-${RUN}@example.com`, pw);
    staff = { cookie: adminCookie };
  }, 180_000);

  let adminCookie = "";
  async function totpSession(email: string, pw: string): Promise<string> {
    const c1 = cookiesOf(await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw }));
    const enable = await call("POST", "/v1/auth/two-factor/enable", { cookie: c1 }, { password: pw });
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    expect((await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: c1 }, { code: totp(secret) })).statusCode).toBe(200);
    const second = await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw });
    const done = await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: cookiesOf(second) }, { code: totp(secret) });
    expect(done.statusCode).toBe(200);
    return cookiesOf(done);
  }
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  it("edits the profile, validating E.164 phone and requiring auth", async () => {
    const b = await buyer();
    expect((await call("GET", "/v1/account", {})).statusCode).toBe(401);
    expect((await call("PATCH", "/v1/account", b.h, { phone: "0701234567" })).statusCode).toBe(400);
    expect((await call("PATCH", "/v1/account", b.h, {})).statusCode).toBe(400);
    const res = await call("PATCH", "/v1/account", b.h, { name: "Sara Ek", locale: "sv", phone: "+46701234567", marketingConsent: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ email: b.email, name: "Sara Ek", locale: "sv", phone: "+46701234567", marketingConsent: true, deletionRequest: null });
    expect((await call("GET", "/v1/account", b.h)).json()).toMatchObject({ name: "Sara Ek", phone: "+46701234567" });
    expect((await call("PATCH", "/v1/account", b.h, { phone: null })).json().phone).toBeNull();
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "account.update"));
    expect(audits.some((a) => a.entityId === b.id)).toBe(true);
  });

  it("exports only the caller's own data", async () => {
    const a = await buyer();
    const o = await buyer();
    await call("PATCH", "/v1/account", a.h, { name: "Alice Own" });
    await call("POST", "/v1/recipients", a.h, { name: "Alice Recipient", countryCode: "US" });
    await call("POST", "/v1/recipients", o.h, { name: "Other Recipient", countryCode: "US" });
    const res = await call("GET", "/v1/account/export", a.h);
    expect(res.statusCode).toBe(200);
    const body = res.json() as Json;
    expect(body.profile).toMatchObject({ email: a.email, name: "Alice Own" });
    expect(body.recipients.map((r: Json) => r.name)).toEqual(["Alice Recipient"]);
    const text = res.body;
    expect(text).not.toContain(o.email);
    expect(text).not.toContain("Other Recipient");
    expect((await call("GET", "/v1/account/export", {})).statusCode).toBe(401);
  });

  it("requires typed confirmation, is idempotent, and is blocked by in-flight orders or wallet balance", async () => {
    const b = await buyer();
    expect((await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: "nope@example.com" })).statusCode).toBe(400);

    const [w] = await db.insert(wallets).values({ userId: b.id, currency: "USD", balanceMinor: 500n }).returning();
    const blocked = await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe("deletion_blocked");
    await db.update(wallets).set({ balanceMinor: 0n }).where(eq(wallets.id, w!.id));

    const [ord] = await db.insert(orders).values({ ref: `SR-T-${RUN}${seq}`, userId: b.id, state: "paid", currency: "USD", subtotalMinor: 100n, deliveryFeeMinor: 0n, discountMinor: 0n, totalMinor: 100n }).returning();
    expect((await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).statusCode).toBe(409);
    await db.update(orders).set({ state: "completed" }).where(eq(orders.id, ord!.id));

    const first = await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email.toUpperCase() });
    expect(first.statusCode).toBe(200);
    const again = await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email });
    expect(again.json().id).toBe(first.json().id);
    expect((await call("GET", "/v1/account", b.h)).json().deletionRequest.id).toBe(first.json().id);
    expect(await db.select().from(accountDeletionRequests).where(eq(accountDeletionRequests.userId, b.id))).toHaveLength(1);
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "account.deletion_requested"));
    expect(audits.filter((a) => a.entityId === first.json().id)).toHaveLength(1);
  });

  it("staff erase: anonymises PII, keeps financial rows, revokes sessions, and is idempotent", async () => {
    const b = await buyer();
    await call("PATCH", "/v1/account", b.h, { name: "Erik Erased", phone: "+46701112233", marketingConsent: true });
    const rid = (await call("POST", "/v1/recipients", b.h, { name: "Mum Erased", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const ad = await call("POST", `/v1/recipients/${rid}/addresses`, b.h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    expect(ad.statusCode).toBe(200);
    const [ord] = await db.insert(orders).values({ ref: `SR-E-${RUN}${seq}`, userId: b.id, state: "completed", currency: "USD", subtotalMinor: 100n, deliveryFeeMinor: 0n, discountMinor: 0n, totalMinor: 100n }).returning();
    const [w] = await db.insert(wallets).values({ userId: b.id, currency: "USD", balanceMinor: 0n }).returning();

    const req = (await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).json() as Json;
    expect((await call("GET", "/v1/admin/account-deletions?status=pending", {})).statusCode).toBe(401);
    expect((await call("POST", `/v1/admin/account-deletions/${req.id}/process`, b.h, { decision: "erase" })).statusCode).toBe(403);
    const list = (await call("GET", "/v1/admin/account-deletions?status=pending", staff)).json() as Json;
    expect(list.requests.map((r: Json) => r.id)).toContain(req.id);

    const done = await call("POST", `/v1/admin/account-deletions/${req.id}/process`, staff, { decision: "erase", note: "ok" });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ status: "processed", note: "ok" });

    const [u] = await db.select().from(users).where(eq(users.id, b.id));
    expect(u).toMatchObject({ name: null, phone: null, marketingConsent: false });
    expect(u!.email).toBe(`deleted-${b.id}@anonymised.invalid`);
    expect(u!.anonymisedAt).not.toBeNull();
    expect(u!.archivedAt).not.toBeNull();
    const [r] = await db.select().from(recipients).where(eq(recipients.id, rid));
    expect(r).toMatchObject({ name: "[erased]", phone: null });
    const [a] = await db.select().from(addresses).where(eq(addresses.recipientId, rid));
    expect(a!.fields).toEqual({});
    // Financial references stay.
    expect((await db.select().from(orders).where(eq(orders.id, ord!.id)))).toHaveLength(1);
    expect((await db.select().from(wallets).where(eq(wallets.id, w!.id)))).toHaveLength(1);
    // Sessions revoked, cookie no longer works.
    expect(await db.select().from(sessions).where(eq(sessions.userId, b.id))).toHaveLength(0);
    expect((await call("GET", "/v1/account", b.h)).statusCode).toBe(401);

    const repeat = await call("POST", `/v1/admin/account-deletions/${req.id}/process`, staff, { decision: "erase" });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json().status).toBe("processed");
    const audits = await db.select().from(auditLog).where(inArray(auditLog.action, ["account.deletion_decided"]));
    expect(audits.filter((x) => x.entityId === req.id)).toHaveLength(1);
    // The audit row holds no PII.
    expect(JSON.stringify(audits.filter((x) => x.entityId === req.id).map((x) => [x.before, x.after, x.data]))).not.toContain("Erik");
  });

  it("blocks erasure while an order is in flight at processing time, and can reject", async () => {
    const b = await buyer();
    const req = (await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).json() as Json;
    await db.insert(orders).values({ ref: `SR-F-${RUN}${seq}`, userId: b.id, state: "in_progress", currency: "USD", subtotalMinor: 100n, deliveryFeeMinor: 0n, discountMinor: 0n, totalMinor: 100n });
    const blocked = await call("POST", `/v1/admin/account-deletions/${req.id}/process`, staff, { decision: "erase" });
    expect(blocked.statusCode).toBe(409);
    expect((await db.select().from(users).where(eq(users.id, b.id)))[0]!.anonymisedAt).toBeNull();
    const rej = await call("POST", `/v1/admin/account-deletions/${req.id}/process`, staff, { decision: "reject", note: "open order" });
    expect(rej.json().status).toBe("rejected");
    expect((await call("GET", "/v1/account", b.h)).json().deletionRequest).toBeNull();
  });

  const mkOrder = async (userId: string, state = "completed") => {
    const [o] = await db.insert(orders).values({ ref: `SR-X-${RUN}${++seq}`, userId, state: state as "completed", currency: "USD", subtotalMinor: 100n, deliveryFeeMinor: 0n, discountMinor: 0n, totalMinor: 100n }).returning();
    return o!;
  };
  const mkDelivery = async (orderId: string) => {
    const [d] = await db.insert(deliveries).values({
      orderId, ref: `D-${RUN}${++seq}`, addressSnapshot: { street: "1 Secret Rd" }, countryCode: "US", deliveryDate: "2030-01-01", currency: "USD",
      giftMessage: "Love, Erik", giftCard: "classic", trackingTokenHash: `hash-${RUN}-${seq}`,
    }).returning();
    return d!;
  };
  async function eraseVia(b: { id: string; email: string; h: Record<string, string> }) {
    const req = (await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).json() as Json;
    const done = await call("POST", `/v1/admin/account-deletions/${req.id}/process`, staff, { decision: "erase" });
    expect(done.statusCode).toBe(200);
    return req.id as string;
  }

  it("privacy:process is admin-only: support is refused and it cannot be minted for an API token", async () => {
    const b = await buyer();
    const req = (await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).json() as Json;
    const pw = "correct-horse-battery";
    const email = `support-${RUN}@example.com`;
    expect((await call("POST", "/v1/admin/staff", staff, { email, roles: ["support"], password: pw })).statusCode).toBe(200);
    const support = { cookie: await totpSession(email, pw) };
    expect((await call("POST", `/v1/admin/account-deletions/${req.id}/process`, support, { decision: "reject" })).statusCode).toBe(403);
    const tok = await call("POST", "/v1/admin/tokens", staff, { name: "x", scopes: ["privacy:process"] });
    expect(tok.statusCode).toBe(400);
    expect(tok.json().code).toBe("invalid_scope");
  });

  it("export uses an allow-list: no hashes, secrets, costs, staff notes; includes caller's other data", async () => {
    const b = await buyer();
    const o = await mkOrder(b.id);
    const d = await mkDelivery(o.id);
    const [rv] = await db.insert(reviews).values({ userId: b.id, orderId: o.id, deliveryId: d.id, rating: 4, comment: "nice", idempotencyKey: `rk-${RUN}${seq}`, moderationNote: "STAFFNOTE", state: "published" }).returning();
    const [issue] = await db.insert(careIssues).values({ ref: `CI-${RUN}${seq}`, userId: b.id, orderId: o.id, category: "late", subject: "Late one", resolutionKey: "RESKEY", idempotencyKey: `ck-${RUN}${seq}` }).returning();
    await db.insert(careMessages).values([
      { issueId: issue!.id, authorKind: "buyer", body: "my own words", idempotencyKey: `m1-${RUN}${seq}` },
      { issueId: issue!.id, authorKind: "staff", body: "INTERNAL-ONLY", internal: true, idempotencyKey: `m2-${RUN}${seq}` },
    ]);
    const [it] = await db.insert(paymentIntents).values({ orderId: o.id, rail: "crypto", state: "pending", amountMinor: 100n, currency: "USD", idempotencyKey: `pi-${RUN}${seq}` }).returning();
    await db.insert(payments).values({ intentId: it!.id, orderId: o.id, rail: "crypto", providerPaymentId: `pp-${RUN}${seq}`, amountMinor: 100n, currency: "USD", raw: { secret: "RAWSECRET" } });
    await db.insert(walletTopups).values({ userId: b.id, currency: "USD", amountMinor: 500n, rail: "crypto", state: "credited", idempotencyKey: `tu-${RUN}${seq}` });
    await call("POST", "/v1/notifications/push/subscriptions", b.h, { endpoint: "https://push.example/x", keys: { p256dh: "P256KEY", auth: "AUTHKEY" }, idempotencyKey: `pk-${RUN}-${seq}` });
    const res = await call("GET", "/v1/account/export", b.h);
    expect(res.statusCode).toBe(200);
    const body = res.json() as Json;
    const text = res.body;
    for (const bad of [`hash-${RUN}`, "trackingTokenHash", "confirmTokenHash", "STAFFNOTE", "moderationNote", "RESKEY", "INTERNAL-ONLY", "RAWSECRET", "P256KEY", "AUTHKEY", "estCostIrrMinor", "fxRateRef", "assigneeId", "idempotencyKey", "\"token\""]) {
      expect(text, bad).not.toContain(bad);
    }
    expect(body.careMessages.map((m: Json) => m.body)).toEqual(["my own words"]);
    expect(body.payments).toHaveLength(1);
    expect(body.walletTopups).toHaveLength(1);
    expect(body.sessions.length).toBeGreaterThan(0);
    expect(body.sessions[0]).not.toHaveProperty("token");
    expect(body.reviews[0].id).toBe(rv!.id);
    expect(body.deliveries[0].giftMessage).toBe("Love, Erik");
  });

  it("erase redacts deliveries, care, reviews, outbox and one-time codes; audit rows hold no PII", async () => {
    const b = await buyer();
    await call("PATCH", "/v1/account", b.h, { name: "Piia Personal", phone: "+46709998877" });
    const o = await mkOrder(b.id);
    const d = await mkDelivery(o.id);
    await db.insert(reviews).values({ userId: b.id, orderId: o.id, deliveryId: d.id, rating: 5, comment: "Piia says hi", recipientFeedback: "Mum loved it", idempotencyKey: `rk-${RUN}${seq}` });
    const [issue] = await db.insert(careIssues).values({ ref: `CI-${RUN}${seq}`, userId: b.id, orderId: o.id, category: "late", subject: "Piia's late flowers", idempotencyKey: `ck-${RUN}${seq}` }).returning();
    await db.insert(careMessages).values([
      { issueId: issue!.id, authorKind: "buyer", body: "call Piia on 070", idempotencyKey: `m1-${RUN}${seq}` },
      { issueId: issue!.id, authorKind: "staff", body: "we will help", idempotencyKey: `m2-${RUN}${seq}` },
    ]);
    await db.insert(notificationsOutbox).values([
      { channel: "email", template: "order_paid", toAddress: b.email, locale: "en", payload: { name: "Piia" }, dedupeKey: `ob1-${RUN}${seq}` },
      { channel: "sms", template: "order_paid", toAddress: "+46709998877", locale: "en", payload: { name: "Piia" }, status: "sent", dedupeKey: `ob2-${RUN}${seq}` },
    ]);
    // a stray OTP in Better Auth's real identifier format
    await db.insert(verifications).values({ identifier: `sign-in-otp-${b.email}`, value: "123456:0", expiresAt: new Date(Date.now() + 60000) });

    await eraseVia(b);

    const [dl] = await db.select().from(deliveries).where(eq(deliveries.id, d.id));
    expect(dl).toMatchObject({ giftMessage: null, giftCard: null, addressSnapshot: { redacted: true } });
    const [rv] = await db.select().from(reviews).where(eq(reviews.userId, b.id));
    expect(rv).toMatchObject({ comment: null, recipientFeedback: null });
    const [ci] = await db.select().from(careIssues).where(eq(careIssues.id, issue!.id));
    expect(ci!.subject).toBe("[erased]");
    const msgs = await db.select().from(careMessages).where(eq(careMessages.issueId, issue!.id));
    expect(msgs.find((m) => m.authorKind === "buyer")!.body).toBe("[erased]");
    expect(msgs.find((m) => m.authorKind === "staff")!.body).toBe("we will help");
    const ob = await db.select().from(notificationsOutbox).where(like(notificationsOutbox.dedupeKey, `ob_-${RUN}${seq}`));
    expect(ob).toHaveLength(2);
    for (const r of ob) expect(r).toMatchObject({ toAddress: "[erased]", payload: {} });
    expect(ob.find((r) => r.dedupeKey!.startsWith("ob1"))!.status).toBe("failed");
    expect(await db.select().from(verifications).where(like(verifications.identifier, `%-otp-${b.email}`))).toHaveLength(0);

    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, b.id));
    const all = JSON.stringify((await db.select().from(auditLog)).filter((x) => x.entityId === b.id || JSON.stringify([x.before, x.after, x.data]).includes(b.id)).map((x) => [x.action, x.before, x.after, x.data]));
    expect(rows.length).toBeGreaterThan(0);
    for (const pii of ["Piia", "+46709998877", b.email, "sv"]) if (pii !== "sv") expect(all).not.toContain(pii);
    const upd = rows.find((x) => x.action === "account.update")!;
    expect(JSON.stringify(upd.after)).toContain("name");
  });

  it("refuses new orders and wallet credits for an erased account", async () => {
    const b = await buyer();
    await eraseVia(b);
    await expect(db.transaction((tx) => assertAccountLive(tx, b.id))).rejects.toMatchObject({ status: 409, code: "account_erased" });
    const live = await buyer();
    await expect(db.transaction((tx) => assertAccountLive(tx, live.id))).resolves.toBeUndefined();
  });

  it("blocks on a pending top-up, an open crypto invoice and an open dispute", async () => {
    const b = await buyer();
    const [tu] = await db.insert(walletTopups).values({ userId: b.id, currency: "USD", amountMinor: 500n, rail: "crypto", state: "created", idempotencyKey: `tu-${RUN}${seq}` }).returning();
    expect((await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).statusCode).toBe(409);
    await db.update(walletTopups).set({ state: "failed" }).where(eq(walletTopups.id, tu!.id));

    const [inv] = await db.insert(cryptoInvoices).values({ topupId: tu!.id, providerId: `inv-${RUN}${seq}`, userId: b.id, currency: "USD", amountMinor: 500n, asset: "USDT", network: "tron", address: "Tx", hostedUrl: "https://x", assetAmount: "5", expiresAt: new Date(Date.now() + 60000) }).returning();
    expect((await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).statusCode).toBe(409);
    await db.update(cryptoInvoices).set({ state: "expired" }).where(eq(cryptoInvoices.id, inv!.id));

    const o = await mkOrder(b.id);
    const [it] = await db.insert(paymentIntents).values({ orderId: o.id, rail: "crypto", state: "pending", amountMinor: 100n, currency: "USD", idempotencyKey: `pi-${RUN}${seq}` }).returning();
    const [p] = await db.insert(payments).values({ intentId: it!.id, orderId: o.id, rail: "crypto", providerPaymentId: `pp-${RUN}${seq}`, amountMinor: 100n, currency: "USD" }).returning();
    const [dp] = await db.insert(disputes).values({ rail: "crypto", providerDisputeId: `dp-${RUN}${seq}`, paymentId: p!.id, orderId: o.id, currency: "USD", amountMinor: 100n, reason: "fraud", state: "open" }).returning();
    expect((await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).statusCode).toBe(409);
    await db.update(disputes).set({ state: "won" }).where(eq(disputes.id, dp!.id));
    expect((await call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })).statusCode).toBe(200);
  });

  it("concurrent deletion requests return the same open request (no 500)", async () => {
    const b = await buyer();
    const rs = await Promise.all([1, 2, 3].map(() => call("POST", "/v1/account/deletion-request", b.h, { confirmEmail: b.email })));
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(new Set(rs.map((r) => r.json().id)).size).toBe(1);
    expect(await db.select().from(accountDeletionRequests).where(and(eq(accountDeletionRequests.userId, b.id), eq(accountDeletionRequests.status, "pending")))).toHaveLength(1);
  });
});
