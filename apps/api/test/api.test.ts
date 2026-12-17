import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb, runMigrations } from "@snapremote/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

let container: StartedPostgreSqlContainer | undefined;
try {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  // Docker may be present but unreachable from the host (firewalls, VPNs): probe before relying on it.
  const probe = new pg.Client({ connectionString: container.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping integration tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
}

describe.skipIf(!container)("api integration", () => {
  let close: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    const url = container!.getConnectionUri();
    await runMigrations(url);
    await runMigrations(url); // idempotent
    const d = createDb(url);
    app = await buildApp({ db: d.db, logLevel: "silent", devMode: true, rateLimit: false });
    close = d.close;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
    await container?.stop();
  });

  it("GET /healthz", async () => {
    const res = await app.inject({ url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", db: "up" });
  });

  it("GET /v1/countries returns the seeded markets", async () => {
    const res = await app.inject({ url: "/v1/countries" });
    expect(res.statusCode).toBe(200);
    const list = res.json().countries as { code: string; enabled: boolean }[];
    expect(list.map((c) => c.code)).toEqual(["AE", "CA", "IR", "SE", "TR", "US"]);
    expect(list.find((c) => c.code === "IR")?.enabled).toBe(true);
  });

  it("GET /openapi.json is OpenAPI 3.1", async () => {
    const res = await app.inject({ url: "/openapi.json" });
    expect(res.json().openapi).toBe("3.1.0");
    expect(Object.keys(res.json().paths)).toContain("/v1/countries");
  });

  it("unknown routes return problem+json", async () => {
    const res = await app.inject({ url: "/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.json().code).toBe("not_found");
  });
});

describe("config", () => {
  it("parses ROLE", async () => {
    const { loadConfig } = await import("../src/config.js");
    expect(loadConfig({ DATABASE_URL: "x", DEV_MODE: "1", ROLE: "api,worker" }).ROLE).toEqual(["api", "worker"]);
    expect(() => loadConfig({ DEV_MODE: "1", ROLE: "api" })).toThrow();
  });
});
