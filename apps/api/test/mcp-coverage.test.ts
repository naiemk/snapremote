import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { alerts, apiTokens, auditLog, countries, createDb, runMigrations } from "@snapremote/db";
import { and, eq } from "drizzle-orm";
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
  console.warn("Docker/Postgres unavailable, skipping integration tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

describe.skipIf(!(container ?? externalUrl))("MCP coverage: disable_country and list_audit_log", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  const rpc = async (headers: Record<string, string>, name: string, args: object) =>
    (
      await app.inject({
        method: "POST",
        url: "/mcp",
        headers: { ...headers, accept: "application/json, text/event-stream", "content-type": "application/json" },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      })
    ).json().result;

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", devMode: true, rateLimit: false });
  }, 120_000);
  afterAll(async () => {
    await close?.();
  });

  it("disable_country switches a country off, is audited with the reason, and is a no-op the second time", async () => {
    const agent = await tokenHeaders(["countries:disable", "countries:read", "audit:read"]);
    await db.update(countries).set({ enabled: true }).where(eq(countries.code, "IR"));
    const first = await rpc(agent, "disable_country", { code: "IR", reason: "emergency stop" });
    expect(first.structuredContent).toEqual({ code: "IR", enabled: false });
    const again = await rpc(agent, "disable_country", { code: "IR", reason: "emergency stop" });
    expect(again.structuredContent).toEqual({ code: "IR", enabled: false });
    const rows = await db.select().from(auditLog).where(and(eq(auditLog.entityType, "country"), eq(auditLog.entityId, "IR")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "country.disable", actorType: "token", before: { enabled: true }, after: { enabled: false, reason: "emergency stop" } });
    const [c] = await db.select().from(countries).where(eq(countries.code, "IR"));
    expect(c!.enabled).toBe(false);
  });

  it("disable_country needs its scope, and re-enabling stays human-only", async () => {
    const reader = await tokenHeaders(["countries:read"]);
    const denied = await rpc(reader, "disable_country", { code: "IR", reason: "nope nope" });
    expect(denied.isError).toBe(true);
    const agent = await tokenHeaders(["countries:disable"]);
    const names = (
      await app.inject({ method: "POST", url: "/mcp", headers: { ...agent, accept: "application/json, text/event-stream", "content-type": "application/json" }, payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } })
    ).json().result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("disable_country");
    expect(names).not.toContain("set_country_enabled");
  });

  it("list_audit_log filters by entity and action prefix, and needs audit:read", async () => {
    const auditor = await tokenHeaders(["audit:read"]);
    const byEntity = await rpc(auditor, "list_audit_log", { entityType: "country", entityId: "IR" });
    expect(byEntity.structuredContent.entries.length).toBeGreaterThan(0);
    expect(byEntity.structuredContent.entries.every((e: { entityId: string }) => e.entityId === "IR")).toBe(true);
    const byPrefix = await rpc(auditor, "list_audit_log", { action: "country.*" });
    expect(byPrefix.structuredContent.entries.every((e: { action: string }) => e.action.startsWith("country."))).toBe(true);
    const none = await rpc(auditor, "list_audit_log", { action: "no_such_action" });
    expect(none.structuredContent.entries).toEqual([]);
    const plain = await tokenHeaders(["catalog:read"]);
    expect((await rpc(plain, "list_audit_log", {})).isError).toBe(true);
  });

  it("audit:read alone gets metadata only for care/cart/staff rows; before/after need the area's read scope", async () => {
    await db.insert(auditLog).values([
      { actorType: "staff", action: "care.reply", entityType: "care_case", entityId: "c1", before: null, after: { message: "private buyer text" } },
      { actorType: "staff", action: "staff.create", entityType: "staff", entityId: "s1", before: null, after: { email: "x@example.com" } },
    ]);
    const auditor = await tokenHeaders(["audit:read"]);
    const r = await rpc(auditor, "list_audit_log", {});
    const rows = r.structuredContent.entries as { entityType: string; before: unknown; after: unknown }[];
    expect(rows.some((e) => e.entityType === "care_case")).toBe(true);
    expect(rows.every((e) => e.before === null && e.after === null)).toBe(true);
    const withCountries = await tokenHeaders(["audit:read", "countries:read"]);
    const c = (await rpc(withCountries, "list_audit_log", { entityType: "country" })).structuredContent.entries as { after: unknown }[];
    expect(c.some((e) => e.after !== null)).toBe(true);
    const page = await rpc(auditor, "list_audit_log", { limit: 1 });
    const id = page.structuredContent.entries[0].id;
    const next = await rpc(auditor, "list_audit_log", { limit: 1, beforeId: Number(id) });
    expect(next.structuredContent.entries[0].id).not.toBe(id);
  });

  it("disable_country raises a critical alert for the admins", async () => {
    const [a] = await db.select().from(alerts).where(eq(alerts.dedupKey, "country_disabled:IR"));
    expect(a).toMatchObject({ rule: "country_disabled", severity: "critical", entityId: "IR" });
  });

  it("tools/list marks read tools readOnlyHint so ChatGPT does not ask to confirm them", async () => {
    const admin = await tokenHeaders(["audit:read", "countries:disable"]);
    const tools = (
      await app.inject({ method: "POST", url: "/mcp", headers: { ...admin, accept: "application/json, text/event-stream", "content-type": "application/json" }, payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } })
    ).json().result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(tools.find((t) => t.name === "list_audit_log")!.annotations.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "disable_country")!.annotations).toEqual({ title: "disable_country", readOnlyHint: false });
  });
});
