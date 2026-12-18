import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { accountDeletionRequests, apiTokens, auditLog, createDb, orders, recipients, addresses, sessions, users, wallets, runMigrations } from "@snapremote/db";
import { eq, inArray } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";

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
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("account self-service and data rights", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let staff: Record<string, string>;
  const RUN = Date.now().toString(36);
  let seq = 0;

  const call = (method: "GET" | "POST" | "PATCH", url: string, headers: Record<string, string>, payload?: unknown) =>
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
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "privacy", prefix: t.prefix, tokenHash: t.hash, scopes: ["customers:read", "privacy:process"] });
    staff = { authorization: `Bearer ${t.token}` };
  }, 180_000);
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
});
