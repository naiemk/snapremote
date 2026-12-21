import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { authRateLimits, createDb, rateLimitHits, runMigrations } from "@snapremote/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Better Auth pins every client to 127.0.0.1 outside production; production makes X-Forwarded-For count.
vi.hoisted(() => {
  process.env.NODE_ENV = "production";
});
const { buildApp } = await import("../src/app.js");
const { consumeWindow } = await import("../src/rate-limit.js");
const { PayPalRail } = await import("../src/payments/paypal.js");
const { Rails } = await import("../src/payments/rails.js");
const rails = new Rails([new PayPalRail({ clientId: "i", clientSecret: "s", webhookId: "w", env: "sandbox", fetch: (async () => new Response("{}")) as unknown as typeof fetch })], "paypal");

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping integration tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

const BASE = "http://localhost:3000";
const RUN = Date.now().toString(36);

describe.skipIf(!available)("rate limits persist in Postgres", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  const mk = (sent: string[] = [], trustProxy: number | false = 1) =>
    buildApp({ db, logLevel: "silent", baseUrl: BASE, authSecret: "x".repeat(40), emailSender: { sendOtp: async (to: string) => void sent.push(to) }, rails, rateLimit: true, trustProxy });

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database rl_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/rl_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
  }, 180_000);
  afterAll(async () => {
    await close?.();
  });

  it("consumeWindow is a sliding window", async () => {
    const key = `t:${RUN}`;
    expect([await consumeWindow(db, key, 2, 200), await consumeWindow(db, key, 2, 200), await consumeWindow(db, key, 2, 200)]).toEqual([true, true, false]);
    await new Promise((r) => setTimeout(r, 250));
    expect(await consumeWindow(db, key, 2, 200)).toBe(true);
  });

  // Better Auth's own limiter allows 3 sends a minute per IP, so the hourly/daily budgets are pre-spent through the same keys.
  const spend = async (key: string, n: number) => {
    for (let i = 0; i < n; i++) await consumeWindow(db, key, 1000, 24 * 60 * 60 * 1000);
  };
  const sendFrom = (app: Awaited<ReturnType<typeof mk>>, email: string, ip: string) =>
    app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE, "x-forwarded-for": ip } });

  it("OTP sends are capped per (email, IP): one IP cannot lock the buyer out of other IPs", async () => {
    const sent: string[] = [];
    const app = await mk(sent);
    const email = `victim-${RUN}@example.com`;
    await spend(`otp-send:${email}:198.51.100.1`, 5);
    expect((await sendFrom(app, email.toUpperCase(), "198.51.100.1")).statusCode).toBe(429);
    expect(sent.length).toBe(0);
    expect((await sendFrom(app, email, "198.51.100.2")).statusCode).toBe(200);
    expect(sent.length).toBe(1);
    await app.close();
  });

  it("OTP sends keep a per-email daily cap across all IPs", async () => {
    const sent: string[] = [];
    const app = await mk(sent);
    const email = `bomb-${RUN}@example.com`;
    await spend(`otp-send-day:${email}`, 30);
    expect((await sendFrom(app, email, "198.51.100.30")).statusCode).toBe(429);
    expect(sent.length).toBe(0);
    expect((await sendFrom(app, `other-${RUN}@example.com`, "198.51.100.30")).statusCode).toBe(200);
    await app.close();
  });

  it("Better Auth limiter state survives an app restart (database storage)", async () => {
    const hit = (app: Awaited<ReturnType<typeof mk>>) =>
      app.inject({ method: "POST", url: "/v1/auth/sign-in/email", payload: { email: "nobody@example.com", password: "wrong-password-123" }, headers: { origin: BASE, "x-forwarded-for": "203.0.113.7" } });
    const a = await mk();
    for (let i = 0; i < 4; i++) await hit(a);
    await a.close();
    const b = await mk();
    expect((await hit(b)).statusCode).toBe(429);
    await b.close();
    expect((await db.select().from(authRateLimits)).length).toBeGreaterThan(0);
  });

  it("limits distinct X-Forwarded-For clients independently only when trustProxy is on", async () => {
    const hit = (app: Awaited<ReturnType<typeof mk>>, ip: string) =>
      app.inject({ method: "POST", url: "/v1/auth/sign-in/email", payload: { email: "nobody@example.com", password: "wrong-password-123" }, headers: { origin: BASE, "x-forwarded-for": ip } });
    const trusted = await mk();
    for (let i = 0; i < 5; i++) await hit(trusted, "198.51.100.1");
    expect((await hit(trusted, "198.51.100.2")).statusCode).not.toBe(429);
    await trusted.close();
    const untrusted = await mk([], false);
    for (let i = 0; i < 5; i++) await hit(untrusted, "198.51.100.11");
    expect((await hit(untrusted, "198.51.100.12")).statusCode).toBe(429);
    await untrusted.close();
  });

  it("confirm endpoint limiter persists across restarts", async () => {
    const hit = (app: Awaited<ReturnType<typeof mk>>) => app.inject({ method: "GET", url: "/v1/confirm/nope", headers: { "x-forwarded-for": "203.0.113.9" } });
    const a = await mk();
    for (let i = 0; i < 20; i++) expect((await hit(a)).statusCode).not.toBe(429);
    await a.close();
    const b = await mk();
    expect((await hit(b)).statusCode).toBe(429);
    await b.close();
    expect((await db.select().from(rateLimitHits)).some((r) => r.key.startsWith("ip:confirm:"))).toBe(true);
  });
});

describe.skipIf(!available)("cookie flags and CSRF origin check", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  const SECURE_BASE = "https://api.example.com";
  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database csrf_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/csrf_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
  }, 180_000);
  afterAll(async () => {
    await close?.();
  });

  it("session cookie is Secure, HttpOnly, SameSite=Lax on an https base URL; cross-origin cookie POSTs are refused", async () => {
    const sent: { to: string; otp: string }[] = [];
    const app = await buildApp({
      db, logLevel: "silent", baseUrl: SECURE_BASE, trustedOrigins: ["https://shop.example.com"], authSecret: "x".repeat(40),
      emailSender: { sendOtp: async (to: string, otp: string) => void sent.push({ to, otp }) }, rails, rateLimit: false,
    });
    const email = `ck-${RUN}@example.com`;
    const h = { origin: SECURE_BASE };
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: h });
    const res = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: sent[0]!.otp }, headers: h });
    expect(res.statusCode).toBe(200);
    const raw = String(res.headers["set-cookie"]);
    expect(raw).toMatch(/__Secure-/);
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
    expect(raw).toMatch(/Secure/);
    const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const post = (headers: Record<string, string>) => app.inject({ method: "POST", url: "/v1/notifications/push/unsubscribe", payload: { endpoint: "https://fcm.googleapis.com/x" }, headers: { cookie, ...headers } });
    expect((await post({ origin: "https://evil.example.net" })).statusCode).toBe(403);
    expect((await post({ "sec-fetch-site": "cross-site" })).statusCode).toBe(403);
    expect((await post({ origin: "https://shop.example.com" })).statusCode).not.toBe(403);
    expect((await post({})).statusCode).not.toBe(403);
    await app.close();
  });
});
