import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { accounts, auditLog, createDb, runMigrations, sessions, users } from "@snapremote/db";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { configureAuthProviders } from "../src/auth/providers.js";
import { seedBootstrapAdmin } from "../src/seed.js";

describe("config blanks", () => {
  it("treats an empty SMTP_URL/SMTP_FROM (compose ${VAR:-}) as unset", () => {
    const c = loadConfig({ DATABASE_URL: "postgres://u:p@h/db", DEV_MODE: "1", SMTP_URL: "", SMTP_FROM: "" });
    expect(c.SMTP_URL).toBeUndefined();
    expect(c.SMTP_FROM).toBe("SnapRemote <no-reply@localhost>");
  });
});

describe("google config", () => {
  const base = { DATABASE_URL: "postgres://x", DEV_MODE: "1" };
  it("blank means unset", () => {
    const c = loadConfig({ ...base, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" });
    expect(c.GOOGLE_CLIENT_ID).toBeUndefined();
  });
  it("one without the other is a boot error", () => {
    expect(() => loadConfig({ ...base, GOOGLE_CLIENT_ID: "id" })).toThrow(/together/);
    expect(() => loadConfig({ ...base, GOOGLE_CLIENT_SECRET: "s" })).toThrow(/together/);
  });
  it("both set is fine", () => {
    expect(loadConfig({ ...base, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" }).GOOGLE_CLIENT_ID).toBe("id");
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
  console.warn("Docker/Postgres unavailable, skipping integration tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

const BASE = "http://localhost:3000";
const STAFF_EMAIL = "staff-google@snapremote.test";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe.skipIf(!(container ?? externalUrl))("google sign-in", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let off: Awaited<ReturnType<typeof buildApp>>;
  let on: Awaited<ReturnType<typeof buildApp>>;
  const realFetch = globalThis.fetch;
  let profile: { sub: string; email: string; email_verified: boolean; name: string };

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    off = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, rateLimit: false });
    on = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, rateLimit: false, google: { clientId: "cid", clientSecret: "csecret" } });
    await seedBootstrapAdmin(db, STAFF_EMAIL, "correct-horse-battery-1", { info() {}, warn() {}, error() {} } as never);
  }, 120_000);
  afterAll(async () => {
    await off?.close();
    await on?.close();
    await close?.();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  /** Runs the whole social flow against `app`, with Google's token endpoint faked. Returns the callback response. */
  async function googleFlow(app: typeof on) {
    const start = await app.inject({ method: "POST", url: "/v1/auth/sign-in/social", headers: { origin: BASE, "content-type": "application/json" }, payload: { provider: "google", callbackURL: "/" } });
    expect(start.statusCode).toBe(200);
    const authUrl = new URL(start.json().url);
    expect(authUrl.host).toBe("accounts.google.com");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(`${BASE}/v1/auth/callback/google`);
    const cookie = ([] as string[]).concat(start.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; ");
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.includes("oauth2.googleapis.com/token")) {
        const idToken = `${b64({ alg: "none" })}.${b64({ iss: "https://accounts.google.com", aud: "cid", ...profile })}.sig`;
        return new Response(JSON.stringify({ access_token: "at", id_token: idToken, token_type: "Bearer", expires_in: 3600 }), { headers: { "content-type": "application/json" } });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    return app.inject({ method: "GET", url: `/v1/auth/callback/google?code=abc&state=${authUrl.searchParams.get("state")}`, headers: { cookie } });
  }

  it("is disabled when unset: no social sign-in, config says false", async () => {
    configureAuthProviders({ google: false }); // process-wide flag: the last buildApp (google on) set it
    expect((await off.inject({ method: "GET", url: "/v1/auth-config" })).json()).toEqual({ google: false });
    const r = await off.inject({ method: "POST", url: "/v1/auth/sign-in/social", headers: { origin: BASE, "content-type": "application/json" }, payload: { provider: "google", callbackURL: "/" } });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("uses GOOGLE_REDIRECT_URI when set (callback via the shop proxy)", async () => {
    const shop = "https://shop.example.com/v1/auth/callback/google";
    const viaShop = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, rateLimit: false, google: { clientId: "cid", clientSecret: "csecret", redirectURI: shop } });
    try {
      const r = await viaShop.inject({ method: "POST", url: "/v1/auth/sign-in/social", headers: { origin: BASE, "content-type": "application/json" }, payload: { provider: "google", callbackURL: "/" } });
      const authUrl = new URL((r.json() as { url: string }).url);
      expect(authUrl.searchParams.get("redirect_uri")).toBe(shop);
    } finally {
      await viaShop.close();
    }
  });

  it("reports enabled when configured", async () => {
    configureAuthProviders({ google: true });
    expect((await on.inject({ method: "GET", url: "/v1/auth-config" })).json()).toEqual({ google: true });
  });

  it("creates a new Google user as a buyer, with a session and an audit row", async () => {
    profile = { sub: "g-1", email: "newbuyer@example.com", email_verified: true, name: "New Buyer" };
    const r = await googleFlow(on);
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).not.toContain("error");
    const [u] = await db.select().from(users).where(eq(users.email, "newbuyer@example.com"));
    expect(u?.kind).toBe("buyer");
    expect(await db.select().from(sessions).where(eq(sessions.userId, u!.id))).toHaveLength(1);
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, u!.id));
    expect(audits.some((a) => a.action === "auth.sign_in")).toBe(true);
  });

  it("refuses an existing staff email: no session, no account link", async () => {
    profile = { sub: "g-staff", email: STAFF_EMAIL, email_verified: true, name: "Staff" };
    const [staff] = await db.select().from(users).where(eq(users.email, STAFF_EMAIL));
    expect(staff?.kind).toBe("staff");
    const r = await googleFlow(on);
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toContain("error=staff_social_forbidden");
    expect(r.headers["set-cookie"]?.toString() ?? "").not.toContain("session_token");
    expect(await db.select().from(sessions).where(eq(sessions.userId, staff!.id))).toHaveLength(0);
    expect((await db.select().from(accounts).where(eq(accounts.userId, staff!.id))).filter((a) => a.providerId === "google")).toHaveLength(0);
  });

  it("links Google to an existing buyer only when Google verified the email", async () => {
    await db.insert(users).values({ email: "existing@example.com", name: "Existing", emailVerified: true, kind: "buyer" } as never);
    profile = { sub: "g-2", email: "existing@example.com", email_verified: false, name: "Existing" };
    const bad = await googleFlow(on);
    expect(bad.headers.location ?? "").toContain("error");
    const [u] = await db.select().from(users).where(eq(users.email, "existing@example.com"));
    expect(await db.select().from(accounts).where(eq(accounts.userId, u!.id))).toHaveLength(0);
    profile = { ...profile, email_verified: true };
    const ok = await googleFlow(on);
    expect(ok.headers.location ?? "").not.toContain("error");
    expect((await db.select().from(accounts).where(eq(accounts.userId, u!.id))).map((a) => a.providerId)).toEqual(["google"]);
  });

  it("refuses a new user when Google has not verified the email", async () => {
    profile = { sub: "g-3", email: "unverified@example.com", email_verified: false, name: "Unverified" };
    const r = await googleFlow(on);
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toContain("error=email_not_verified");
    expect(r.headers["set-cookie"]?.toString() ?? "").not.toContain("session_token");
    expect(await db.select().from(users).where(eq(users.email, "unverified@example.com"))).toHaveLength(0);
  });
});

describe("google config", () => {
  const prod = { DATABASE_URL: "postgres://u:p@h/db", BETTER_AUTH_SECRET: "x".repeat(40), PUBLIC_BASE_URL: "https://api.example.com", SMTP_URL: "smtp://h", PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", PAYPAL_WEBHOOK_ID: "c", TRUSTED_ORIGINS: "https://shop.example.com", GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs" };
  it("requires a redirect URI on a trusted origin with the callback path outside dev mode", () => {
    expect(() => loadConfig(prod)).toThrow(/GOOGLE_REDIRECT_URI/);
    expect(() => loadConfig({ ...prod, GOOGLE_REDIRECT_URI: "https://evil.example.org/v1/auth/callback/google" })).toThrow(/TRUSTED_ORIGINS/);
    expect(() => loadConfig({ ...prod, GOOGLE_REDIRECT_URI: "https://shop.example.com/cb" })).toThrow(/callback\/google/);
    expect(loadConfig({ ...prod, GOOGLE_REDIRECT_URI: "https://shop.example.com/v1/auth/callback/google" }).GOOGLE_REDIRECT_URI).toBe("https://shop.example.com/v1/auth/callback/google");
  });
});
