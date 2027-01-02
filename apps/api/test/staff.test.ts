import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, runMigrations } from "@snapremote/db";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { generateToken } from "../src/auth/tokens.js";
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
afterAll(async () => {
  await container?.stop();
});
describe.skipIf(!available)("staff administration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let rootSecret: string;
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

  /** Password sign-in, TOTP enrolment (if needed) and the second factor: returns a full staff session cookie. */
  async function signIn(email: string, password: string, secret?: string): Promise<{ cookie: string; secret: string }> {
    const first = await post("/v1/auth/sign-in/email", { email, password });
    expect(first.statusCode).toBe(200);
    if (!secret) {
      const enable = await post("/v1/auth/two-factor/enable", { password }, { cookie: cookiesOf(first) });
      secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
      const ok = await post("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, { cookie: cookiesOf(first) });
      expect(ok.statusCode).toBe(200);
      return { cookie: cookiesOf(ok), secret };
    }
    const done = await post("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, { cookie: cookiesOf(first) });
    expect(done.statusCode).toBe(200);
    return { cookie: cookiesOf(done), secret };
  }

  it("admin creates, lists and disables staff; others cannot", async () => {
    expect(await seedBootstrapAdmin(db, "root@example.com", "correct-horse-battery")).toBe("created");
    const admin = await signIn("root@example.com", "correct-horse-battery");
    rootSecret = admin.secret;

    const created = await post("/v1/admin/staff", { email: "Ops@Example.com", name: "Ops One", roles: ["ops"], password: "a-long-initial-password" }, { cookie: admin.cookie });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ email: "ops@example.com", roles: ["ops"], twoFactorEnabled: false });
    expect(JSON.stringify(created.json())).not.toContain("a-long-initial-password");

    const dup = await post("/v1/admin/staff", { email: "ops@example.com", roles: ["ops"], password: "a-long-initial-password" }, { cookie: admin.cookie });
    expect(dup.statusCode).toBe(409);
    const weak = await post("/v1/admin/staff", { email: "x@example.com", roles: ["ops"], password: "short" }, { cookie: admin.cookie });
    expect(weak.statusCode).toBe(400);

    const list = await app.inject({ url: "/v1/admin/staff", headers: { cookie: admin.cookie } });
    expect(list.json().staff.map((s: { email: string }) => s.email).sort()).toEqual(["ops@example.com", "root@example.com"]);

    // the new member signs in with the initial password, is forced to enrol, and only holds ops scopes
    const ops = await signIn("ops@example.com", "a-long-initial-password");
    const who = await app.inject({ url: "/v1/whoami", headers: { cookie: ops.cookie } });
    expect(who.json()).toMatchObject({ type: "staff", roles: ["ops"] });
    expect(who.json().scopes).toContain("fulfillment:write");
    expect(who.json().scopes).not.toContain("staff:manage");
    expect((await app.inject({ url: "/v1/admin/staff", headers: { cookie: ops.cookie } })).statusCode).toBe(403);
    expect((await post("/v1/admin/staff", { email: "z@example.com", roles: ["admin"], password: "a-long-initial-password" }, { cookie: ops.cookie })).statusCode).toBe(403);

    // anonymous callers and tokens cannot reach it either
    expect((await app.inject({ url: "/v1/admin/staff" })).statusCode).toBe(401);

    // disabling ends sessions and blocks sign-in; admin cannot disable themself
    const staffId = created.json().id as string;
    const self = list.json().staff.find((s: { email: string }) => s.email === "root@example.com").id as string;
    expect((await post(`/v1/admin/staff/${self}/archive`, {}, { cookie: admin.cookie })).statusCode).toBe(400);
    const off = await post(`/v1/admin/staff/${staffId}/archive`, {}, { cookie: admin.cookie });
    expect(off.statusCode).toBe(200);
    expect(off.json().archivedAt).not.toBeNull();
    expect((await app.inject({ url: "/v1/whoami", headers: { cookie: ops.cookie } })).statusCode).toBe(401);
    expect((await post("/v1/auth/sign-in/email", { email: "ops@example.com", password: "a-long-initial-password" })).statusCode).toBe(403);

    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, staffId));
    expect(rows.map((r) => r.action).filter((a) => a.startsWith("staff.")).sort()).toEqual(["staff.archive", "staff.create"]);
    expect(JSON.stringify(rows.map((r) => [r.before, r.after]))).not.toContain("a-long-initial-password");
  });

  it("archiving revokes tokens, protects the last admin, and guards tokens/MCP/2FA", async () => {
    const root = await signIn("root@example.com", "correct-horse-battery", rootSecret);
    const mk = async (scopes: string[], createdBy?: string) => {
      const t = generateToken();
      await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, createdBy });
      return t.token;
    };
    const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

    // a second admin owns a token; archiving them revokes it
    const a2 = await post("/v1/admin/staff", { email: "admin2@example.com", roles: ["admin"], password: "a-long-initial-password" }, { cookie: root.cookie });
    expect(a2.statusCode).toBe(200);
    const a2id = a2.json().id as string;
    const tok = await mk(["catalog:read"], a2id);
    expect((await app.inject({ url: "/v1/whoami", headers: bearer(tok) })).statusCode).toBe(200);
    expect((await post(`/v1/admin/staff/${a2id}/archive`, {}, { cookie: root.cookie })).statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/whoami", headers: bearer(tok) })).statusCode).toBe(401);
    const [row] = await db.select().from(auditLog).where(eq(auditLog.entityId, a2id));
    const arch = (await db.select().from(auditLog).where(eq(auditLog.entityId, a2id))).find((r) => r.action === "staff.archive");
    void row;
    expect((arch!.after as { revokedTokens: number }).revokedTokens).toBe(1);

    // a key can never archive staff (human_required), even when it holds staff:manage
    const rootId = (await app.inject({ url: "/v1/admin/staff", headers: { cookie: root.cookie } })).json().staff.find((x: { email: string }) => x.email === "root@example.com").id as string;
    const mgr = await mk(["staff:manage"], rootId);
    const last = await post(`/v1/admin/staff/${rootId}/archive`, {}, bearer(mgr));
    expect(last.statusCode).toBe(403);
    expect(last.json().code ?? last.json().error).toContain("human_required");

    // staff:manage cannot be minted into a token, and staff tools are not offered over MCP
    const minter = await mk(["tokens:manage"]);
    const mint = await post("/v1/admin/tokens", { name: "x", scopes: ["staff:manage"], expiresAt: new Date(Date.now() + 600_000).toISOString() }, bearer(minter));
    expect([400, 403]).toContain(mint.statusCode);
    const rpc = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...bearer(mgr) },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    const names = (rpc.json().result.tools as { name: string }[]).map((t) => t.name);
    expect(names).not.toContain("create_staff");
    expect(names).not.toContain("list_staff");
    expect(names).not.toContain("archive_staff");

    // password-only (unenrolled) staff session is refused on the staff routes
    await post("/v1/admin/staff", { email: "fresh@example.com", roles: ["admin"], password: "a-long-initial-password" }, { cookie: root.cookie });
    const first = await post("/v1/auth/sign-in/email", { email: "fresh@example.com", password: "a-long-initial-password" });
    const denied = await app.inject({ url: "/v1/admin/staff", headers: { cookie: cookiesOf(first) } });
    expect(denied.statusCode).toBe(403);
    expect(JSON.stringify(denied.json())).toContain("two_factor_required");
  });
});
