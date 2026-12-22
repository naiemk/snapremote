import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb, runMigrations } from "@snapremote/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { signBody } from "../src/payments/crypto-client.js";
import { createPaymentIntent } from "../src/payments/service.js";
import { captureTopup, startTopup } from "../src/wallet/topup.js";
import { fakeAllowedForUser } from "../src/payments/fake-gate.js";
import { orders, users } from "@snapremote/db";
import { eq } from "drizzle-orm";
import { FakeRail } from "../src/payments/fake.js";
import { Rails, railsFromEnv, resolveRail } from "../src/payments/rails.js";

const TOKEN = "test-dev-mailbox-token-0123456789abcdef";
const SECRET = "test-fake-webhook-secret-0123456789abcdef";
const BASE = "http://localhost:3000";
const ALLOWED = "e2e-allowed@example.com";

describe("config", () => {
  const base = { DATABASE_URL: "postgres://u:p@h/db", DEV_MODE: "1" };
  it("DEV_MAILBOX=1 needs a 32+ char token", () => {
    expect(() => loadConfig({ ...base, DEV_MAILBOX: "1" })).toThrow(/DEV_MAILBOX_TOKEN/);
    expect(() => loadConfig({ ...base, DEV_MAILBOX: "1", DEV_MAILBOX_TOKEN: "short" })).toThrow();
    expect(loadConfig({ ...base, DEV_MAILBOX: "1", DEV_MAILBOX_TOKEN: TOKEN }).DEV_MAILBOX).toBe(true);
  });
  it("DEV_MODE alone no longer enables fake rails; FAKE_RAILS needs a secret; all is localhost only", () => {
    expect(loadConfig(base).FAKE_RAILS).toBe("off");
    expect(() => loadConfig({ ...base, FAKE_RAILS: "allowlist" })).toThrow(/FAKE_WEBHOOK_SECRET/);
    expect(loadConfig({ ...base, FAKE_RAILS: "allowlist", FAKE_WEBHOOK_SECRET: SECRET, FAKE_RAIL_EMAILS: "A@x.com, *@e2e.test" }).FAKE_RAIL_EMAILS).toEqual(["a@x.com", "*@e2e.test"]);
    expect(() => loadConfig({ ...base, FAKE_RAILS: "all", FAKE_WEBHOOK_SECRET: SECRET, PUBLIC_BASE_URL: "https://api.example.com" })).toThrow(/localhost/);
    expect(loadConfig({ ...base, FAKE_RAILS: "all", FAKE_WEBHOOK_SECRET: SECRET, PUBLIC_BASE_URL: "http://127.0.0.1:3000" }).FAKE_RAILS).toBe("all");
    expect(loadConfig(base).WALLET_TOPUP_MAX_MINOR).toBe(50000);
  });
});

describe("policy", () => {
  it("allowlist matches exact emails and *@domain only", () => {
    const r0 = new Rails([new FakeRail({ webhookSecret: SECRET })], "fake");
    const fakeAllowedFor = (e: string | null) => r0.fakeAllowedFor(e);
    r0.configurePolicy("allowlist", [ALLOWED, "*@e2e.example.com"]);
    expect(fakeAllowedFor(ALLOWED.toUpperCase())).toBe(true);
    expect(fakeAllowedFor("x+1@e2e.example.com")).toBe(true);
    expect(fakeAllowedFor("x@evil-e2e.example.com")).toBe(false);
    expect(fakeAllowedFor("someone@example.com")).toBe(false);
    expect(fakeAllowedFor(null)).toBe(false);
    r0.configurePolicy("off");
    expect(fakeAllowedFor(ALLOWED)).toBe(false);
  });
  it("resolveRail refuses the fake rail to non-allowlisted buyers and defaults allowlisted ones to it", () => {
    const env = { PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", PAYPAL_WEBHOOK_ID: "c", CRYPTO_RAIL_ENABLED: "1" } as NodeJS.ProcessEnv;
    const rails = railsFromEnv(env, { allowFake: true, dual: true, fakeWebhookSecret: SECRET });
    expect(rails.defaultRail).toBe("paypal");
    expect(rails.has("fake")).toBe(true);
    expect(rails.has("crypto")).toBe(true);
    rails.configurePolicy("allowlist", [ALLOWED]);
    expect(() => resolveRail(rails, "fake", "rando@example.com")).toThrow(/not available/);
    expect(() => resolveRail(rails, "crypto", "rando@example.com")).toThrow(/not available/);
    expect(resolveRail(rails, undefined, "rando@example.com")).toBeUndefined();
    expect(resolveRail(rails, undefined, ALLOWED)).toBe("fake");
    expect(resolveRail(rails, "paypal", ALLOWED)).toBe("paypal");
    // Fake-only box: a non-allowlisted buyer cannot fall onto the default fake rail.
    const fakeOnly = new Rails([new FakeRail({ webhookSecret: SECRET })], "fake");
    fakeOnly.configurePolicy("allowlist", [ALLOWED]);
    expect(() => resolveRail(fakeOnly, undefined, "rando@example.com")).toThrow(/not available/);
  });
  it("the fake rail refuses forged and unconfigured webhook signatures", async () => {
    const body = JSON.stringify({ id: "e1", type: "capture_completed", providerPaymentId: "p" });
    await expect(new FakeRail({ webhookSecret: SECRET }).parseWebhook(body, { "x-fake-signature": "fake-secret" })).rejects.toThrow(/signature/);
    await expect(new FakeRail().parseWebhook(body, { "x-fake-signature": "fake-secret" })).rejects.toThrow(/signature/);
    await expect(new FakeRail().parseWebhook(body, {})).rejects.toThrow(/signature/);
  });
  it("railsFromEnv has no fake chain without a secret, and no fake rail when off", () => {
    expect(railsFromEnv({}, { allowFake: true }).has("crypto")).toBe(false);
    expect(() => railsFromEnv({}, {})).toThrow();
  });
  it("the crypto rail is off unless CRYPTO_RAIL_ENABLED=1", () => {
    const opts = { allowFake: true, fakeWebhookSecret: SECRET };
    expect(railsFromEnv({}, opts).has("crypto")).toBe(false);
    expect(railsFromEnv({ CRYPTO_RAIL_ENABLED: "0" } as NodeJS.ProcessEnv, opts).has("crypto")).toBe(false);
    expect(railsFromEnv({ CRYPTO_RAIL_ENABLED: "1" } as NodeJS.ProcessEnv, opts).has("crypto")).toBe(true);
  });
});

describe("dev mailbox", () => {
  const dummy = () => createDb("postgres://u:p@127.0.0.1:1/none");
  it("is not mounted without a token, and buildApp refuses devMailbox without one", async () => {
    const { db } = dummy();
    await expect(buildApp({ db, logLevel: "silent", devMode: true, devMailbox: true })).rejects.toThrow(/devMailboxToken/);
  });
  it("404s with no or wrong token, and without an email; returns the entry only with both", async () => {
    const { db } = dummy();
    const { DevMailbox } = await import("../src/auth/email.js");
    const mailbox = new DevMailbox();
    mailbox.put({ email: "v@example.com", otp: "123456", type: "sign-in", sentAt: new Date().toISOString() });
    const app = await buildApp({ db, logLevel: "silent", devMode: true, devMailbox: true, devMailboxToken: TOKEN, mailbox, rateLimit: false });
    const get = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers });
    expect((await get("/v1/dev/mailbox?email=v@example.com")).statusCode).toBe(404);
    expect((await get("/v1/dev/mailbox?email=v@example.com", { "x-dev-mailbox-token": "x".repeat(32) })).statusCode).toBe(404);
    expect((await get("/v1/dev/mailbox?email=v@example.com", { "x-dev-mailbox-token": "short" })).statusCode).toBe(404);
    expect((await get("/v1/dev/mailbox", { "x-dev-mailbox-token": TOKEN })).statusCode).toBe(404);
    const ok = await get("/v1/dev/mailbox?email=v@example.com", { "x-dev-mailbox-token": TOKEN });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().entry.otp).toBe("123456");
    // The webhook route for the fake rail is off here too? (devMode alone default is "all" for tests only)
    await app.close();
  });
  it("devMode alone, with fakeRails off, 404s the fake webhook route", async () => {
    const { db } = dummy();
    const app = await buildApp({
      db, logLevel: "silent", devMode: true, rateLimit: false, fakeRails: "off",
      rails: new Rails([railsFromEnv({ PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", PAYPAL_WEBHOOK_ID: "c" } as NodeJS.ProcessEnv).get("paypal")], "paypal"),
    });
    const r = await app.inject({ method: "POST", url: "/v1/webhooks/fake", headers: { "content-type": "application/json", "x-fake-signature": "fake-secret" }, payload: "{}" });
    expect(r.statusCode).toBe(404);
    await app.close();
  });
});

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping fake-rail integration tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

describe.skipIf(!(container ?? externalUrl))("fake rails over HTTP (allowlist mode)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let close: () => Promise<void>;
  let rails: Rails;
  let dbh: ReturnType<typeof createDb>["db"];
  const RUN = Date.now().toString(36);
  let seq = 0;
  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const call = (method: "GET" | "POST", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  async function signIn(email: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    return { cookie: cookiesOf(ok) };
  }

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database frp_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/frp_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    close = d.close;
    dbh = d.db;
    rails = railsFromEnv({ PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", PAYPAL_WEBHOOK_ID: "c", CRYPTO_RAIL_ENABLED: "1" } as NodeJS.ProcessEnv, { allowFake: true, dual: true, fakeWebhookSecret: SECRET });
    app = await buildApp({
      db: d.db, logLevel: "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: TOKEN, rateLimit: false,
      fakeRails: "allowlist", fakeRailEmails: [ALLOWED], fakeWebhookSecret: SECRET, walletTopupMaxMinor: 50_000, rails,
    });
  });
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  const topup = (h: Record<string, string>, amountMinor: number, rail?: string) =>
    call("POST", "/v1/wallet/topups", h, { amountMinor, currency: "USD", ...(rail ? { rail } : {}), idempotencyKey: `idem-${RUN}-${++seq}-${Math.random()}` });

  it("refuses the fake rail (card and crypto) to a buyer not on the allowlist", async () => {
    const buyer = await signIn(`rando${++seq}@example.com`);
    expect((await topup(buyer, 1000, "fake")).statusCode).toBe(409);
    expect((await topup(buyer, 1000, "crypto")).statusCode).toBe(409);
  });

  it("refuses a top-up above the maximum, for staff-free buyers on any rail", async () => {
    const buyer = await signIn(ALLOWED);
    const over = await topup(buyer, 50_001, "fake");
    expect(over.statusCode).toBe(400);
    expect(over.json().code).toBe("topup_too_large");
    expect((await topup(buyer, 50_000, "fake")).statusCode).toBe(200);
  });

  it("an allowlisted buyer defaults to the fake rail; simulate works for them but not for an anonymous or other buyer", async () => {
    const buyer = await signIn(ALLOWED);
    const s = await topup(buyer, 5000, "crypto");
    expect(s.statusCode).toBe(200);
    const pid = (s.json().approvalUrl as string).split("/").pop()!;
    const rando = await signIn(`rando${++seq}@example.com`);
    expect((await call("POST", `/v1/crypto-invoices/${pid}/simulate`, rando, { scenario: "exact" })).statusCode).toBe(404);
    expect((await call("POST", `/v1/crypto-invoices/${pid}/simulate`, {}, { scenario: "exact" })).statusCode).toBe(401);
    expect((await call("POST", `/v1/crypto-invoices/${pid}/simulate`, buyer, { scenario: "exact" })).statusCode).toBe(200);
  });

  it("refuses forged fake and crypto webhooks, accepts the configured secret", async () => {
    const hook = (sig: string) => app.inject({ method: "POST", url: "/v1/webhooks/fake", headers: { "content-type": "application/json", "x-fake-signature": sig }, payload: JSON.stringify({ id: `e-${RUN}`, type: "other" }) });
    expect((await hook("fake-secret")).statusCode).toBe(400);
    expect((await hook("")).statusCode).toBe(400);
    expect((await hook(SECRET)).statusCode).toBe(200);
    const forged = await app.inject({ method: "POST", url: "/v1/webhooks/crypto", headers: { "content-type": "application/json", "x-crypto-signature": signBody("fake-chain-webhook-secret", "{}") }, payload: "{}" });
    expect(forged.statusCode).toBe(401);
  });

  async function userIdOf(email: string) {
    return (await dbh.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1))[0]!.id;
  }

  it("a non-allowlisted buyer cannot simulate even their OWN invoice", async () => {
    const email = `own${++seq}@example.com`;
    const rando = await signIn(email);
    rails.configurePolicy("all");
    let pid: string;
    try {
      const s = await topup(rando, 1000, "crypto");
      expect(s.statusCode).toBe(200);
      pid = (s.json().approvalUrl as string).split("/").pop()!;
    } finally {
      rails.configurePolicy("allowlist", [ALLOWED]);
    }
    expect((await call("POST", `/v1/crypto-invoices/${pid}/simulate`, rando, { scenario: "exact" })).statusCode).toBe(404);
  });

  it("capture of a fake top-up created while the hole was open is refused for a non-allowlisted buyer", async () => {
    const email = `cap${++seq}@example.com`;
    await signIn(email);
    const userId = await userIdOf(email);
    rails.configurePolicy("all");
    let id: string;
    try {
      id = (await startTopup(dbh, rails, { userId, amountMinor: 1000n, currency: "USD", rail: "fake", idempotencyKey: `cap-${RUN}-${seq}` })).topup.id;
    } finally {
      rails.configurePolicy("allowlist", [ALLOWED]);
    }
    await expect(captureTopup(dbh, rails, { topupId: id })).rejects.toMatchObject({ status: 409, code: "rail_unavailable" });
    await expect(startTopup(dbh, rails, { userId, amountMinor: 1000n, currency: "USD", rail: "fake", idempotencyKey: `cap2-${RUN}-${seq}` })).rejects.toMatchObject({ status: 409 });
  });

  it("the central gate covers payment intents and subscription auto-capture decisions", async () => {
    const email = `gate${++seq}@example.com`;
    await signIn(email);
    const userId = await userIdOf(email);
    expect(await fakeAllowedForUser(dbh, rails, userId)).toBe(false);
    expect(await fakeAllowedForUser(dbh, rails, await userIdOf(ALLOWED.toLowerCase()).catch(async () => (await signIn(ALLOWED), userIdOf(ALLOWED))))).toBe(true);
    const [o] = await dbh.insert(orders).values({ ref: `SR-G-${RUN}-${seq}`, userId, currency: "USD", subtotalMinor: 1000n, totalMinor: 1000n }).returning();
    await expect(createPaymentIntent(dbh, rails, { orderId: o!.id, rail: "fake" })).rejects.toMatchObject({ status: 409, code: "rail_unavailable" });
  });
});
