import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { auditLog, createDb, runMigrations } from "@snapremote/db";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { seedBootstrapAdmin } from "../src/seed.js";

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
  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, rateLimit: false });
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
});
