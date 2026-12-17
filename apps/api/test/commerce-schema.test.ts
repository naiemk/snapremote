import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { runMigrations } from "@snapremote/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let container: StartedPostgreSqlContainer | undefined;
let url = process.env.TEST_DATABASE_URL;
if (!url) {
  try {
    container = await new PostgreSqlContainer("postgres:17-alpine").start();
    const probe = new pg.Client({ connectionString: container.getConnectionUri(), connectionTimeoutMillis: 5000 });
    await probe.connect();
    await probe.end();
    url = container.getConnectionUri();
  } catch (err) {
    console.warn("Docker/Postgres unavailable, skipping commerce schema tests:", (err as Error).message);
    await container?.stop().catch(() => undefined);
    container = undefined;
  }
}

describe.skipIf(!url)("M1 commerce schema (0004_m1_commerce)", () => {
  let client: pg.Client;

  beforeAll(async () => {
    await runMigrations(url!);
    await runMigrations(url!); // idempotent
    client = new pg.Client({ connectionString: url });
    await client.connect();
  }, 120_000);

  afterAll(async () => {
    await client?.end();
    await container?.stop();
  });

  const account = async (code: string) =>
    (await client.query("select id from ledger_accounts where code = $1", [code])).rows[0].id as string;

  async function post(key: string, lines: [string, number, number][]) {
    await client.query("begin");
    try {
      const e = await client.query(
        "insert into journal_entries (posting_key, source_type, source_id) values ($1,'test',$1) returning id",
        [key],
      );
      for (const [code, d, c] of lines) {
        await client.query(
          "insert into journal_lines (entry_id, account_id, debit_minor, credit_minor, currency) values ($1,$2,$3,$4,'USD')",
          [e.rows[0].id, await account(code), d, c],
        );
      }
      await client.query("commit");
      return e.rows[0].id as string;
    } catch (err) {
      await client.query("rollback");
      throw err;
    }
  }

  it("applies on an empty db and seeds settings and the chart of accounts", async () => {
    const s = await client.query("select key, value from settings where key in ('iran_enabled','free_delivery_threshold:US')");
    expect(s.rows.find((r) => r.key === "iran_enabled").value).toBe(true);
    expect(s.rows).toHaveLength(2);
    const n = await client.query("select count(*)::int as n from ledger_accounts");
    expect(n.rows[0].n).toBeGreaterThan(20);
    const t = await client.query("select count(*)::int as n from information_schema.tables where table_schema='public' and table_name in ('orders','deliveries','order_items','payment_intents','journal_lines','products','addresses','idempotency_keys','notifications_outbox')");
    expect(t.rows[0].n).toBe(9);
  });

  it("has the order state enum values", async () => {
    const r = await client.query("select unnest(enum_range(null::order_state))::text as v");
    expect(r.rows.map((x) => x.v)).toEqual([
      "draft",
      "awaiting_payment",
      "paid",
      "in_progress",
      "completed",
      "partially_refunded",
      "refunded",
      "expired",
      "cancelled",
    ]);
    const d = await client.query("select unnest(enum_range(null::delivery_state))::text as v");
    expect(d.rows.map((x) => x.v)).toContain("placed_with_vendor");
  });

  it("accepts a balanced entry", async () => {
    await expect(post("ok-1", [["1005", 500, 0], ["2010", 0, 500]])).resolves.toBeTruthy();
  });

  it("rejects an unbalanced entry at commit", async () => {
    await expect(post("bad-1", [["1005", 500, 0], ["2010", 0, 499]])).rejects.toThrow(/unbalanced/);
    const r = await client.query("select 1 from journal_entries where posting_key = 'bad-1'");
    expect(r.rowCount).toBe(0);
  });

  it("rejects an entry with no lines", async () => {
    await client.query("begin");
    await client.query("insert into journal_entries (posting_key, source_type, source_id) values ('empty','t','t')");
    await expect(client.query("commit")).rejects.toThrow(/no lines/);
  });

  it("journal entries and lines are append-only", async () => {
    await expect(client.query("update journal_lines set debit_minor = 1")).rejects.toThrow(/append-only/);
    await expect(client.query("delete from journal_lines")).rejects.toThrow(/append-only/);
    await expect(client.query("update journal_entries set memo = 'x'")).rejects.toThrow(/append-only/);
    await expect(client.query("delete from journal_entries")).rejects.toThrow(/append-only/);
    await expect(client.query("truncate journal_lines")).rejects.toThrow(/append-only/);
  });

  it("rejects a line with both or neither side", async () => {
    await client.query("begin");
    const e = await client.query("insert into journal_entries (posting_key, source_type, source_id) values ('both','t','t') returning id");
    await expect(
      client.query("insert into journal_lines (entry_id, account_id, debit_minor, credit_minor, currency) values ($1,$2,1,1,'USD')", [
        e.rows[0].id,
        await account("1005"),
      ]),
    ).rejects.toThrow(/one_side/);
    await client.query("rollback");
  });
});
