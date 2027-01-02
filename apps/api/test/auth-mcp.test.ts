import { PayPalRail } from "../src/payments/paypal.js";
import { Rails } from "../src/payments/rails.js";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, runMigrations, users, verifications } from "@snapremote/db";
import { createHmac } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { generateToken } from "../src/auth/tokens.js";
import { seedBootstrapAdmin } from "../src/seed.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
// TEST_DATABASE_URL: use an existing empty Postgres (handy when the host cannot reach container ports).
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

const BASE = "http://localhost:3000";
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secretB32: string, offset = 0): string {
  let bits = "";
  for (const ch of secretB32.replace(/=+$/, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const available = Boolean(container ?? externalUrl);
// Stop the shared container only after every describe block has run.
afterAll(async () => {
  await container?.stop();
});
describe.skipIf(!available)("auth, RBAC, tokens, audit, MCP", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url, payload: payload as object, headers: { origin: BASE, ...headers } });
  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");

  const inAnHour = () => new Date(Date.now() + 3_600_000);
  async function tokenWith(scopes: string[], extra: Partial<typeof apiTokens.$inferInsert> = {}) {
    const t = generateToken();
    const [row] = await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, ...extra }).returning();
    return { token: t.token, id: row!.id };
  }
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  it("buyer signs in with an email OTP and is a plain user", async () => {
    const email = "buyer@example.com";
    const send = await post("/v1/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
    expect(send.statusCode).toBe(200);
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    expect(entry.otp).toMatch(/^\d{6}$/);

    const bad = await post("/v1/auth/sign-in/email-otp", { email, otp: "000000" });
    expect(bad.statusCode).toBeGreaterThanOrEqual(400);

    const ok = await post("/v1/auth/sign-in/email-otp", { email, otp: entry.otp });
    expect(ok.statusCode).toBe(200);
    const who = await app.inject({ url: "/v1/whoami", headers: { cookie: cookiesOf(ok) } });
    expect(who.statusCode).toBe(200);
    expect(who.json()).toMatchObject({ type: "user", email, scopes: [] });
    // buyers hold no staff scopes
    const denied = await app.inject({ url: "/v1/admin/tokens", headers: { cookie: cookiesOf(ok) } });
    expect(denied.statusCode).toBe(403);
  });

  it("buyer can reset the password twice: both 200 and both audited", async () => {
    const email = "resetter@example.com";
    // the account must exist for a reset OTP to be sent: create it via a sign-in OTP first
    await post("/v1/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
    const first = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json().entry.otp;
    expect((await post("/v1/auth/sign-in/email-otp", { email, otp: first })).statusCode).toBe(200);
    for (let i = 0; i < 2; i++) {
      const send = await post("/v1/auth/email-otp/send-verification-otp", { email, type: "forget-password" });
      expect(send.statusCode).toBe(200);
      const otp = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json().entry.otp;
      const res = await post("/v1/auth/email-otp/reset-password", { email, otp, password: `new-long-password-${i}` });
      expect(res.statusCode).toBe(200);
    }
    const [u] = await db.select().from(users).where(eq(users.email, email));
    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, u!.id));
    expect(rows.filter((r) => r.action === "auth.password_reset")).toHaveLength(2);
  });

  it("staff need TOTP: password alone yields no usable session, OTP sign-in is refused", async () => {
    expect(await seedBootstrapAdmin(db, "root@example.com", "correct-horse-battery")).toBe("created");
    expect(await seedBootstrapAdmin(db, "other@example.com", "correct-horse-battery")).toBe("skipped");

    // email OTP is not a way in for staff
    const viaOtp = await post("/v1/auth/email-otp/send-verification-otp", { email: "root@example.com", type: "sign-in" });
    expect(viaOtp.statusCode).toBe(403);

    // password sign-in before enrolment: session exists but every scoped call is refused
    const first = await post("/v1/auth/sign-in/email", { email: "root@example.com", password: "correct-horse-battery" });
    expect(first.statusCode).toBe(200);
    const cookie = cookiesOf(first);
    const refused = await app.inject({ url: "/v1/admin/tokens", headers: { cookie } });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe("two_factor_required");

    // enrol TOTP
    const enable = await post("/v1/auth/two-factor/enable", { password: "correct-horse-battery" }, { cookie });
    expect(enable.statusCode).toBe(200);
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    const verify = await post("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, { cookie });
    expect(verify.statusCode).toBe(200);

    // sign in again: the password step returns a 2FA challenge and no session
    const second = await post("/v1/auth/sign-in/email", { email: "root@example.com", password: "correct-horse-battery" });
    expect(second.json().twoFactorRedirect).toBe(true);
    expect(second.cookies.some((c) => c.name.includes("session_token") && c.value)).toBe(false);
    const noSession = await app.inject({ url: "/v1/whoami", headers: { cookie: cookiesOf(second) } });
    expect(noSession.statusCode).toBe(401);

    // second factor completes it
    const done = await post("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, { cookie: cookiesOf(second) });
    expect(done.statusCode).toBe(200);
    const who = await app.inject({ url: "/v1/whoami", headers: { cookie: cookiesOf(done) } });
    expect(who.json()).toMatchObject({ type: "staff", email: "root@example.com", roles: ["admin"] });
    expect(who.json().scopes).toContain("tokens:manage");

    // admin session can use the admin routes (cookie auth)
    const list = await app.inject({ url: "/v1/admin/tokens", headers: { cookie: cookiesOf(done) } });
    expect(list.statusCode).toBe(200);

    // password change, sign-out (on a second session) and 2FA disable (which ends the staff sessions)
    const signedCookie = cookiesOf(done);
    expect((await post("/v1/auth/change-password", { currentPassword: "correct-horse-battery", newPassword: "even-better-horse-staple" }, { cookie: signedCookie })).statusCode).toBe(200);
    const again = await post("/v1/auth/sign-in/email", { email: "root@example.com", password: "even-better-horse-staple" });
    const second2 = await post("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, { cookie: cookiesOf(again) });
    expect(second2.statusCode).toBe(200);
    expect((await post("/v1/auth/sign-out", {}, { cookie: cookiesOf(second2) })).statusCode).toBe(200);
    expect((await post("/v1/auth/two-factor/disable", { password: "even-better-horse-staple" }, { cookie: signedCookie })).statusCode).toBe(200);

    const [rootUser] = await db.select().from(users).where(eq(users.email, "root@example.com"));
    const events = await db.select().from(auditLog).where(eq(auditLog.entityId, rootUser!.id));
    const actions = events.map((e) => e.action);
    for (const a of ["auth.sign_in", "auth.two_factor_enable", "auth.two_factor_disable", "auth.password_change", "auth.sign_out"]) {
      expect(actions, a).toContain(a);
    }
    expect(events.every((e) => e.actorType === "staff")).toBe(true);
    // password-only steps of a 2FA challenge are not sign-ins: three completed sign-ins in this test
    expect(actions.filter((a) => a === "auth.sign_in")).toHaveLength(3);
  });

  it("scope denial is 403 problem+json; missing credentials are 401", async () => {
    const { token } = await tokenWith(["catalog:read"]);
    const res = await post("/v1/admin/tokens", { name: "x", scopes: ["catalog:read"] }, bearer(token));
    expect(res.statusCode).toBe(403);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.json()).toMatchObject({ status: 403, code: "forbidden" });

    const anon = await app.inject({ url: "/v1/admin/tokens" });
    expect(anon.statusCode).toBe(401);
    expect(anon.json().code).toBe("unauthorized");
    const junk = await app.inject({ url: "/v1/whoami", headers: bearer("sr_nope") });
    expect(junk.statusCode).toBe(401);
  });

  it("create, use, list and revoke a token; mutations are audited", async () => {
    const admin = await tokenWith(["tokens:manage", "catalog:read"], { expiresAt: inAnHour() });
    const expiresAt = new Date(Date.now() + 1_800_000).toISOString();
    const created = await post("/v1/admin/tokens", { name: "agent", scopes: ["catalog:read"], expiresAt }, bearer(admin.token));
    expect(created.statusCode).toBe(200);
    const body = created.json();
    expect(body.token).toMatch(/^sr_/);
    expect(body.prefix).toBe(body.token.slice(0, 11));

    // stored hashed, never in clear
    const [stored] = await db.select().from(apiTokens).where(eq(apiTokens.id, body.id));
    expect(stored!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(body.token);

    // human-only scope refused
    const bad = await post("/v1/admin/tokens", { name: "x", scopes: ["staff:manage"] }, bearer(admin.token));
    expect(bad.statusCode).toBe(400);
    // pricing:publish is grantable to a key, but only by a holder (no escalation)
    const publishNoHold = await post("/v1/admin/tokens", { name: "x", scopes: ["pricing:publish"] }, bearer(admin.token));
    expect(publishNoHold.statusCode).toBe(403);
    expect(publishNoHold.json().code ?? publishNoHold.json().error).toBe("scope_escalation");
    const publisher = await tokenWith(["tokens:manage", "pricing:publish"], { expiresAt: inAnHour() });
    expect((await post("/v1/admin/tokens", { name: "x", scopes: ["pricing:publish"], expiresAt }, bearer(publisher.token))).statusCode).toBe(200);

    expect((await app.inject({ url: "/v1/whoami", headers: bearer(body.token) })).json()).toMatchObject({ type: "token", scopes: ["catalog:read"] });
    const listed = await app.inject({ url: "/v1/admin/tokens", headers: bearer(admin.token) });
    expect(listed.json().tokens.some((t: { id: string }) => t.id === body.id)).toBe(true);

    const revoked = await app.inject({ method: "DELETE", url: `/v1/admin/tokens/${body.id}`, headers: bearer(admin.token) });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().revokedAt).not.toBeNull();
    expect((await app.inject({ url: "/v1/whoami", headers: bearer(body.token) })).statusCode).toBe(401);

    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, body.id)).orderBy(desc(auditLog.id));
    expect(rows.map((r) => r.action)).toEqual(["api_token.revoke", "api_token.create"]);
    const [rev, cre] = rows;
    expect(cre).toMatchObject({ actorType: "token", actorId: admin.id, entityType: "api_token" });
    expect(JSON.stringify(cre!.after)).not.toContain(body.token);
    expect((rev!.before as { revokedAt: unknown }).revokedAt).toBeNull();
    expect((rev!.after as { revokedAt: unknown }).revokedAt).not.toBeNull();
    // failed calls leave no audit row
    const count = (await db.select().from(auditLog)).length;
    await post("/v1/admin/tokens", { name: "x", scopes: ["catalog:read"] }, bearer((await tokenWith(["catalog:read"])).token));
    expect((await db.select().from(auditLog)).length).toBe(count);
  });

  it("token minting cannot escalate scopes or lifetime, and revoking a parent revokes its children", async () => {
    const hour = inAnHour();
    const parent = await tokenWith(["tokens:manage", "catalog:read"], { expiresAt: hour });
    const mint = (body: object, token = parent.token) => post("/v1/admin/tokens", { name: "c", ...body }, bearer(token));
    const soon = new Date(Date.now() + 600_000).toISOString();

    const esc = await mint({ scopes: ["reports:read"], expiresAt: soon });
    expect(esc.statusCode).toBe(403);
    expect(esc.json().code).toBe("scope_escalation");
    expect((await mint({ scopes: ["catalog:read"] })).statusCode).toBe(400); // token-minted tokens need an expiry
    expect((await mint({ scopes: ["catalog:read"], expiresAt: new Date(Date.now() + 7_200_000).toISOString() })).statusCode).toBe(400); // beyond parent's
    expect((await mint({ scopes: ["catalog:read"], expiresAt: new Date(Date.now() - 1000).toISOString() })).statusCode).toBe(400); // past

    // a parent with no expiry still requires an explicit child expiry
    const open = await tokenWith(["tokens:manage", "catalog:read"]);
    expect((await mint({ scopes: ["catalog:read"] }, open.token)).statusCode).toBe(400);

    const ok = await mint({ scopes: ["catalog:read"], expiresAt: soon });
    expect(ok.statusCode).toBe(200);
    const [child] = await db.select().from(apiTokens).where(eq(apiTokens.id, ok.json().id));
    expect(child!.parentTokenId).toBe(parent.id);
    const grandchild = await mint({ scopes: ["catalog:read"], expiresAt: soon }, ok.json().token); // child lacks tokens:manage
    expect(grandchild.statusCode).toBe(403);

    // a child of a child (manage scope kept) is revoked when the root is
    const mid = await mint({ scopes: ["tokens:manage", "catalog:read"], expiresAt: soon });
    const leaf = await mint({ scopes: ["catalog:read"], expiresAt: soon }, mid.json().token);
    expect(leaf.statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/whoami", headers: bearer(leaf.json().token) })).statusCode).toBe(200);
    await app.inject({ method: "DELETE", url: `/v1/admin/tokens/${parent.id}`, headers: bearer((await tokenWith(["tokens:manage"])).token) });
    for (const t of [ok.json().token, mid.json().token, leaf.json().token]) {
      expect((await app.inject({ url: "/v1/whoami", headers: bearer(t) })).statusCode).toBe(401);
    }
  });

  it("staff cannot use any email-OTP or password-reset path", async () => {
    const email = "root@example.com";
    const paths: [string, object][] = [
      ["/v1/auth/email-otp/send-verification-otp", { email, type: "forget-password" }],
      ["/v1/auth/forget-password/email-otp", { email }],
      ["/v1/auth/email-otp/reset-password", { email, otp: "123456", password: "another-long-password" }],
      ["/v1/auth/email-otp/check-verification-otp", { email, type: "sign-in", otp: "123456" }],
      ["/v1/auth/sign-in/email-otp", { email, otp: "123456" }],
      ["/v1/auth/request-password-reset", { email }],
    ];
    for (const [url, body] of paths) expect((await post(url, body)).statusCode, url).toBe(403);

    // a reset token for a staff account is refused whether it arrives in the body or the query string
    const [staff] = await db.select().from(users).where(eq(users.email, email));
    for (const where of ["body", "query"] as const) {
      const token = `staff-reset-${where}`;
      await db.insert(verifications).values({ identifier: `reset-password:${token}`, value: staff!.id, expiresAt: new Date(Date.now() + 600_000) });
      const url = where === "query" ? `/v1/auth/reset-password?token=${token}` : "/v1/auth/reset-password";
      const body = where === "query" ? { newPassword: "another-long-password" } : { token, newPassword: "another-long-password" };
      expect((await post(url, body)).statusCode, where).toBe(403);
    }
  });

  it("archived users cannot sign in and lose their session", async () => {
    const email = "archived@example.com";
    await post("/v1/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
    const otp = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json().entry.otp;
    const signedIn = await post("/v1/auth/sign-in/email-otp", { email, otp });
    expect(signedIn.statusCode).toBe(200);
    const cookie = cookiesOf(signedIn);
    expect((await app.inject({ url: "/v1/whoami", headers: { cookie } })).statusCode).toBe(200);
    await db.update(users).set({ archivedAt: new Date() }).where(eq(users.email, email));
    expect((await app.inject({ url: "/v1/whoami", headers: { cookie } })).statusCode).toBe(401);
    expect((await post("/v1/auth/email-otp/send-verification-otp", { email, type: "sign-in" })).statusCode).toBe(403);
    expect((await post("/v1/auth/sign-in/email-otp", { email, otp })).statusCode).toBe(403);
  });

  it("lastUsedAt is throttled and revoking twice audits once", async () => {
    const admin = await tokenWith(["tokens:manage"]);
    const target = await tokenWith(["catalog:read"]);
    await app.inject({ url: "/v1/whoami", headers: bearer(target.token) });
    const [first] = await db.select().from(apiTokens).where(eq(apiTokens.id, target.id));
    expect(first!.lastUsedAt).not.toBeNull();
    await app.inject({ url: "/v1/whoami", headers: bearer(target.token) });
    const [second] = await db.select().from(apiTokens).where(eq(apiTokens.id, target.id));
    expect(second!.lastUsedAt!.getTime()).toBe(first!.lastUsedAt!.getTime());

    for (let i = 0; i < 2; i++) {
      expect((await app.inject({ method: "DELETE", url: `/v1/admin/tokens/${target.id}`, headers: bearer(admin.token) })).statusCode).toBe(200);
    }
    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, target.id));
    expect(rows.filter((r) => r.action === "api_token.revoke")).toHaveLength(1);
  });

  describe("MCP", () => {
    const rpc = async (token: string | undefined, method: string, params?: unknown) => {
      const res = await app.inject({
        method: "POST",
        url: "/mcp",
        headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...(token ? bearer(token) : {}) },
        payload: { jsonrpc: "2.0", id: 1, method, params },
      });
      return res;
    };

    it("requires a bearer token", async () => {
      expect((await rpc(undefined, "tools/list")).statusCode).toBe(401);
    });

    describe("key in the URL (/mcp/k/:key)", () => {
      const urlRpc = (key: string, extra: Record<string, string> = {}, method = "tools/list") =>
        app.inject({
          method: "POST",
          url: `/mcp/k/${encodeURIComponent(key)}`,
          headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...extra },
          payload: { jsonrpc: "2.0", id: 1, method },
        });

      it("authenticates like a bearer token, with the same scope filter", async () => {
        const plain = await tokenWith(["catalog:read"]);
        const res = await urlRpc(plain.token);
        expect(res.statusCode).toBe(200);
        const names = (res.json().result.tools as { name: string }[]).map((t) => t.name);
        expect(names).toContain("list_products");
        expect(names).not.toContain("create_product");
      });

      it("refuses bad, revoked and non-token keys, and never echoes the key", async () => {
        const bad = await urlRpc("sr_not-a-real-key");
        expect(bad.statusCode).toBe(401);
        expect(bad.body).not.toContain("sr_not-a-real-key");
        expect((await urlRpc("hello")).statusCode).toBe(401);
        const admin = await tokenWith(["tokens:manage"]);
        const victim = await tokenWith(["catalog:read"]);
        expect((await app.inject({ method: "DELETE", url: `/v1/admin/tokens/${victim.id}`, headers: bearer(admin.token) })).statusCode).toBe(200);
        expect((await urlRpc(victim.token)).statusCode).toBe(401);
      });

      it("refuses a header plus a URL key, and keys that can manage keys", async () => {
        const plain = await tokenWith(["catalog:read"]);
        expect((await urlRpc(plain.token, bearer(plain.token))).statusCode).toBe(400);
        const admin = await tokenWith(["tokens:manage", "catalog:read"]);
        const res = await urlRpc(admin.token);
        expect(res.statusCode).toBe(403);
        expect(res.json().code ?? res.body).toContain("scope_not_allowed_in_url");
      });

      it("a session cookie never stands in for a bad URL key", async () => {
        const email = "mcp-url-cookie@example.com";
        await post("/v1/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
        const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
        const cookie = cookiesOf(await post("/v1/auth/sign-in/email-otp", { email, otp: entry.otp }));
        // The cookie alone works on /mcp; on /mcp/k/ with a key that is not a token it must not.
        expect((await app.inject({ method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream", "content-type": "application/json", cookie }, payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).statusCode).toBe(200);
        expect((await urlRpc("not-a-token", { cookie })).statusCode).toBe(401);
        expect((await urlRpc("sr_bogus", { cookie })).statusCode).toBe(401);
      });

      it("never echoes a key in error bodies, whatever the path shape", async () => {
        for (const url of ["//mcp/k/sr_secret1", "/mcp//k/sr_secret1", "/MCP/k/sr_secret1", "/mcp/k/sr_secret1/"]) {
          const res = await app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: {} });
          expect(res.body).not.toContain("sr_secret1");
        }
      });

      it("only POST is allowed", async () => {
        const plain = await tokenWith(["catalog:read"]);
        expect((await app.inject({ method: "GET", url: `/mcp/k/${plain.token}` })).statusCode).toBe(405);
      });
    });

    it("tools/list is generated from the registry and filtered by scope", async () => {
      const plain = await tokenWith(["catalog:read"]);
      const names = ((await rpc(plain.token, "tools/list")).json().result.tools as { name: string }[]).map((t) => t.name).sort();
      expect(names).toEqual(expect.arrayContaining(["list_countries", "whoami", "browse_products", "list_products"]));
      expect(names).not.toContain("create_product");
      expect(names).not.toContain("list_api_tokens");

      const admin = await tokenWith(["tokens:manage"]);
      const tools = (await rpc(admin.token, "tools/list")).json().result.tools as { name: string; inputSchema: { type: string; properties: object } }[];
      const adminNames = tools.map((t) => t.name);
      expect(adminNames).toEqual(expect.arrayContaining(["create_api_token", "list_api_tokens", "list_countries", "revoke_api_token", "whoami"]));
      expect(adminNames).not.toContain("list_products");
      expect(tools.find((t) => t.name === "create_api_token")!.inputSchema.properties).toHaveProperty("scopes");
    });

    it("buyer sessions get buyer tools; tokens never see them; the kill switch is not a tool", async () => {
      const email = "mcp-buyer@example.com";
      await post("/v1/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
      const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
      const cookie = cookiesOf(await post("/v1/auth/sign-in/email-otp", { email, otp: entry.otp }));
      const call = (method: string, params?: unknown) =>
        app.inject({ method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream", "content-type": "application/json", cookie }, payload: { jsonrpc: "2.0", id: 1, method, params } });
      const names = ((await call("tools/list")).json().result.tools as { name: string }[]).map((t) => t.name).sort();
      expect(names).toEqual(
        [
          "browse_categories", "browse_content_page", "browse_content_pages", "browse_product", "browse_products",
          "check_address_service_area", "create_address", "create_address_confirm_link", "create_recipient", "delete_address", "delete_recipient",
          "get_recipient", "list_countries", "list_recipients", "update_address", "update_recipient", "whoami",
          "get_cart", "set_cart_country", "add_cart_delivery", "update_cart_delivery", "remove_cart_delivery", "add_cart_item", "update_cart_item", "remove_cart_item",
          "quote_checkout", "create_order", "pay_order", "capture_order_payment", "list_orders", "get_order", "cancel_order", "create_tracking_link", "get_tracking",
          "create_care_issue", "list_my_care_issues", "get_my_care_issue", "reply_my_care_issue",
          "create_subscription", "list_subscriptions", "get_subscription", "update_subscription", "skip_next_subscription_cycle",
          "pause_subscription", "resume_subscription", "cancel_subscription",
          "get_wallet", "list_wallet_transactions", "start_wallet_topup", "capture_wallet_topup", "pay_order_with_wallet",
          "get_crypto_invoice", "get_payment_rails",
          "get_push_config", "get_auth_config", "subscribe_push", "unsubscribe_push", "get_notification_preferences", "update_notification_preferences",
          "browse_packages", "browse_package", "add_cart_package", "remove_cart_package",
          "create_review", "list_my_reviews", "list_product_reviews", "get_my_referral", "claim_referral",
          "search_products", "popular_searches", "request_product",
          "list_policies", "accept_policies", "list_my_policy_acceptances",
          "get_account", "update_account", "export_account_data", "request_account_deletion", "claim_guest_orders",
          "list_cities", "geo_search",
        ].sort(),
      );
      for (const hidden of ["set_card_rail_kill_switch", "set_country_payment_rails", "get_payment_rail_settings", "simulate_crypto_payment"]) expect(names).not.toContain(hidden);
      const created = (await call("tools/call", { name: "create_recipient", arguments: { name: "Mom", countryCode: "US", phone: "+12025550123" } })).json().result;
      expect(created.isError).toBeUndefined();
      const listed = (await call("tools/call", { name: "list_recipients", arguments: {} })).json().result;
      expect(listed.structuredContent.recipients.map((r: { id: string }) => r.id)).toContain(created.structuredContent.id);

      // A token holding tokens:manage still gets no buyer tools, and calling one is denied.
      const all = await tokenWith(["tokens:manage"]);
      const tokenNames = ((await rpc(all.token, "tools/list")).json().result.tools as { name: string }[]).map((t) => t.name);
      expect(tokenNames).not.toContain("create_recipient");
      const denied = (await rpc(all.token, "tools/call", { name: "list_recipients", arguments: {} })).json().result;
      expect(denied.isError).toBe(true);
    });

    it("tools/call honours scopes and runs the same handlers", async () => {
      const plain = await tokenWith(["catalog:read"]);
      const denied = (await rpc(plain.token, "tools/call", { name: "list_api_tokens", arguments: {} })).json().result;
      expect(denied.isError).toBe(true);
      // hidden from tools/list, so also not callable: same predicate
      expect(denied.structuredContent).toMatchObject({ status: 404, code: "unknown_tool" });

      const who = (await rpc(plain.token, "tools/call", { name: "whoami", arguments: {} })).json().result;
      expect(who.structuredContent).toMatchObject({ type: "token", scopes: ["catalog:read"] });
      const countries = (await rpc(plain.token, "tools/call", { name: "list_countries", arguments: {} })).json().result;
      expect(countries.structuredContent.countries.map((c: { code: string }) => c.code)).toContain("IR");

      const admin = await tokenWith(["tokens:manage", "reports:read"]);
      const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
      const created = (await rpc(admin.token, "tools/call", { name: "create_api_token", arguments: { name: "via-mcp", scopes: ["reports:read"], expiresAt } })).json().result;
      expect(created.isError).toBeUndefined();
      const [row] = await db.select().from(auditLog).where(eq(auditLog.entityId, created.structuredContent.id));
      expect(row).toMatchObject({ action: "api_token.create", actorType: "token", actorId: admin.id });

      const human = (await rpc(admin.token, "tools/call", { name: "create_api_token", arguments: { name: "kill", scopes: ["countries:write"], expiresAt } })).json().result;
      expect(human.isError).toBe(true);
      expect(await db.select().from(apiTokens).where(eq(apiTokens.name, "kill"))).toHaveLength(0);

      const invalid = (await rpc(admin.token, "tools/call", { name: "create_api_token", arguments: { name: "" } })).json().result;
      expect(invalid.structuredContent.code).toBe("validation_error");
    });
  });
});

describe("startup safety", () => {
  const dummy = () => createDb("postgres://u:p@127.0.0.1:1/none");

  it("does not mount the dev mailbox unless DEV_MAILBOX=1", async () => {
    const { db } = dummy();
    const app = await buildApp({ db, logLevel: "silent", devMode: true });
    expect((await app.inject({ url: "/v1/dev/mailbox" })).statusCode).toBe(404);
    await app.close();
  });

  it("refuses to build without secrets or a real sender outside dev mode", async () => {
    const { db } = dummy();
    await expect(buildApp({ db, logLevel: "silent" })).rejects.toThrow(/devMode/);
    const sender = { sendOtp: async () => undefined };
    const pp = new PayPalRail({ clientId: "i", clientSecret: "s", webhookId: "w", env: "sandbox", fetch: (async () => new Response("{}")) as unknown as typeof fetch });
    const rails = new Rails([pp], "paypal");
    await expect(buildApp({ db, logLevel: "silent", authSecret: "x".repeat(32), baseUrl: "https://a.example", emailSender: sender })).rejects.toThrow(/PAYPAL_CLIENT_ID/);
    await expect(buildApp({ db, logLevel: "silent", authSecret: "x".repeat(32), baseUrl: "https://a.example", emailSender: sender, rails })).resolves.toBeDefined();
    await expect(buildApp({ db, logLevel: "silent", authSecret: "x".repeat(32), baseUrl: "https://a.example" })).rejects.toThrow(/emailSender/);
  });

  it("loadConfig requires secret, base URL and SMTP unless DEV_MODE=1", () => {
    const base = { DATABASE_URL: "postgres://x" };
    expect(() => loadConfig(base)).toThrow(/BETTER_AUTH_SECRET, PUBLIC_BASE_URL, SMTP_URL/);
    expect(() => loadConfig({ ...base, NODE_ENV: "", BETTER_AUTH_SECRET: "s".repeat(32), PUBLIC_BASE_URL: "https://a.example" })).toThrow(/SMTP_URL/);
    expect(loadConfig({ ...base, DEV_MODE: "1" }).DEV_MODE).toBe(true);
    expect(loadConfig({ ...base, BETTER_AUTH_SECRET: "s".repeat(32), PUBLIC_BASE_URL: "https://a.example", SMTP_URL: "smtp://localhost", PAYPAL_CLIENT_ID: "id", PAYPAL_CLIENT_SECRET: "sec", PAYPAL_WEBHOOK_ID: "wh" }).DEV_MAILBOX).toBe(false);
    expect(() => loadConfig({ ...base, BETTER_AUTH_SECRET: "s".repeat(32), PUBLIC_BASE_URL: "https://a.example", SMTP_URL: "smtp://localhost" })).toThrow(/PAYPAL_CLIENT_ID/);
  });
});

describe.skipIf(!available)("bootstrap admin seed", () => {
  it("does not crash when the email already belongs to a buyer", async () => {
    const admin = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri() });
    await admin.connect();
    await admin.query("DROP DATABASE IF EXISTS seedtest");
    await admin.query("CREATE DATABASE seedtest");
    await admin.end();
    const u = new URL(externalUrl ?? container!.getConnectionUri());
    u.pathname = "/seedtest";
    await runMigrations(u.toString());
    const d = createDb(u.toString());
    await d.db.insert(users).values({ email: "Taken@Example.com", kind: "buyer" });
    const warnings: string[] = [];
    const log = { warn: (_o: object, m: string) => void warnings.push(m) };
    expect(await seedBootstrapAdmin(d.db, "taken@example.com", "correct-horse-battery", log)).toBe("email_taken");
    expect(warnings).toHaveLength(1);
    expect(await d.db.select().from(users)).toHaveLength(1);
    await d.close();
  });
});
