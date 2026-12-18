import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb, runMigrations } from "@snapremote/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceCheck } from "../src/routes/recipients.js";
import { seedDemoAreas, seedDemoCatalog } from "../src/seed.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping seed tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

describe.skipIf(!available)("demo seed", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    ({ db, close } = createDb(url));
  });
  afterAll(async () => close?.());

  it("seeds catalog and country-wide areas once; pilot countries are served, Iran is not", async () => {
    expect(await seedDemoCatalog(db)).toBe("seeded");
    expect(await seedDemoAreas(db)).toBe("seeded");
    expect(await seedDemoAreas(db)).toBe("skipped");
    for (const c of ["US", "CA", "SE", "AE", "TR"]) {
      const sc = await serviceCheck(db, c, null, null);
      expect(sc.served, c).toBe(true);
      expect(sc.deliveryDays).toHaveLength(6);
      expect(sc.deliveryWindows).toHaveLength(2);
    }
    expect((await serviceCheck(db, "IR", null, null)).served).toBe(false);
  });
});
