import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { auditLog, createDb, runMigrations, staffRoles } from "@snapremote/db";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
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
describe.skipIf(!available)("delegated human-only tokens", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let cookie = "";
  let adminId = "";

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false });
    await seedBootstrapAdmin(db, "root@example.com", "correct-horse-battery");
    const first = await post("/v1/auth/sign-in/email", { email: "root@example.com", password: "correct-horse-battery" });
    const c1 = cookiesOf(first);
    const enable = await post("/v1/auth/two-factor/enable", { password: "correct-horse-battery" }, { cookie: c1 });
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    await post("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, { cookie: c1 });
    const second = await post("/v1/auth/sign-in/email", { email: "root@example.com", password: "correct-horse-battery" });
    const done = await post("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, { cookie: cookiesOf(second) });
    cookie = cookiesOf(done);
    adminId = (await app.inject({ url: "/v1/whoami", headers: { cookie } })).json().id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  const send = (method: "POST" | "PUT", url: string, payload: unknown, headers: Record<string, string>) =>
    app.inject({ method, url, payload: payload as object, headers: { origin: BASE, ...headers } });
  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) => send("POST", url, payload, headers);
  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const expiresAt = () => new Date(Date.now() + 3_600_000).toISOString();

  async function complianceUpdate(token: string) {
    const cur = (await app.inject({ url: "/v1/admin/compliance/settings", headers: bearer(token) })).json();
    return send("PUT", "/v1/admin/compliance/settings", { ...cur, reason: "delegated key test" }, bearer(token));
  }

  it("a staff-created key holds human-only scopes, works, and audits the user it acts for", async () => {
    const res = await post("/v1/admin/tokens", { name: "owner-agent", scopes: ["compliance:admin", "compliance:read", "countries:write"], expiresAt: expiresAt() }, { cookie });
    expect(res.statusCode).toBe(200);
    const { token, id } = res.json();
    expect((await app.inject({ url: "/v1/whoami", headers: bearer(token) })).json().scopes).toContain("compliance:admin");
    expect((await complianceUpdate(token)).statusCode).toBe(200);
    const pricing = await send("PUT", "/v1/admin/delivery-pricing/IR", { feeMinor: 500, freeAboveMinor: null }, bearer(token));
    expect(pricing.statusCode).toBe(200);
    const rows = await db.select().from(auditLog).where(eq(auditLog.actorId, id));
    const update = rows.find((r) => r.action.includes("compliance"));
    expect(update).toMatchObject({ actorType: "token" });
    expect(update!.after).toMatchObject({ onBehalfOf: adminId });
    expect(rows.some((r) => (r.after as { onBehalfOf?: string } | null)?.onBehalfOf === adminId && r.action.includes("delivery"))).toBe(true);
  });

  it("a token-created token asking for a human-only scope gets 400", async () => {
    const parent = (await post("/v1/admin/tokens", { name: "parent", scopes: ["tokens:manage", "compliance:admin"], expiresAt: expiresAt() }, { cookie })).json();
    const res = await post("/v1/admin/tokens", { name: "child", scopes: ["compliance:admin"], expiresAt: expiresAt() }, bearer(parent.token));
    expect(res.statusCode).toBe(400);
  });

  it("a key whose creator lost the role gets 403 on human-only tools", async () => {
    const { token } = (await post("/v1/admin/tokens", { name: "revoked-role", scopes: ["compliance:admin", "compliance:read"], expiresAt: expiresAt() }, { cookie })).json();
    expect((await complianceUpdate(token)).statusCode).toBe(200);
    await db.delete(staffRoles).where(eq(staffRoles.userId, adminId));
    const res = await send("PUT", "/v1/admin/compliance/settings", { reason: "should not pass" }, bearer(token));
    expect(res.statusCode).toBe(403);
    expect((await app.inject({ url: "/v1/whoami", headers: bearer(token) })).json().scopes).not.toContain("compliance:admin");
    await db.insert(staffRoles).values({ userId: adminId, role: "admin" });
  });
});
