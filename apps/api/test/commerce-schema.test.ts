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
    expect(s.rows.map((r) => r.key)).toEqual(["free_delivery_threshold:US"]);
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

  it("rejects appending lines to an already-committed entry in a later tx", async () => {
    const id = await post("old-entry", [["1005", 100, 0], ["2010", 0, 100]]);
    await client.query("begin");
    await expect(
      client.query("insert into journal_lines (entry_id, account_id, debit_minor, credit_minor, currency) values ($1,$2,5,0,'USD')", [
        id,
        await account("1005"),
      ]),
    ).rejects.toThrow(/only be added in the transaction/);
    await client.query("rollback");
  });

  it("ledger accounts: only name/active updatable, never deleted", async () => {
    await expect(client.query("update ledger_accounts set code = 'x' where code = '1005'")).rejects.toThrow(/only name and active/);
    await client.query("update ledger_accounts set name = name where code = '1005'");
    await expect(client.query("delete from ledger_accounts")).rejects.toThrow(/cannot be deleted/);
    await expect(client.query("truncate ledger_accounts cascade")).rejects.toThrow(/cannot be deleted/);
  });

  describe("orders, payments and refunds", () => {
    let userId: string;
    let orderId: string;
    let paymentId: string;
    let seq = 0;

    async function mkOrder(currency = "USD", sub = 1000, fee = 100, disc = 0) {
      const n = ++seq;
      return (
        await client.query(
          "insert into orders (ref, user_id, currency, subtotal_minor, delivery_fee_minor, discount_minor, total_minor) values ($1,$2,$3,$4::bigint,$5::bigint,$6::bigint,$4::bigint+$5::bigint-$6::bigint) returning id",
          [`SR-T-${n}`, userId, currency, sub, fee, disc],
        )
      ).rows[0].id as string;
    }
    async function mkPayment(oid: string, currency = "USD", amount = 1100) {
      const n = ++seq;
      const i = (
        await client.query(
          "insert into payment_intents (order_id, rail, amount_minor, currency, idempotency_key) values ($1,'fake',$2,$3,$4) returning id",
          [oid, amount, currency, `idem-${n}`],
        )
      ).rows[0].id;
      return (
        await client.query(
          "insert into payments (intent_id, order_id, rail, provider_payment_id, amount_minor, currency) values ($1,$2,'fake',$3,$4,$5) returning id",
          [i, oid, `pp-${n}`, amount, currency],
        )
      ).rows[0].id as string;
    }
    const refund = (pid: string, oid: string, amount: number, extra: { provider?: string | null; state?: string } = {}) => {
      const n = ++seq;
      return client.query(
        "insert into refunds (payment_id, order_id, rail, state, amount_minor, currency, reason, provider_refund_id, idempotency_key) values ($1,$2,'fake',$3,$4,'USD','r',$5,$6) returning id",
        [pid, oid, extra.state ?? "pending", amount, extra.provider ?? null, `ridem-${n}`],
      );
    };

    beforeAll(async () => {
      userId = (await client.query("insert into users (email) values ('buyer@example.com') returning id")).rows[0].id;
      orderId = await mkOrder();
      paymentId = await mkPayment(orderId);
    });

    it("rejects an order whose total does not add up", async () => {
      await expect(
        client.query("insert into orders (ref, user_id, currency, subtotal_minor, delivery_fee_minor, discount_minor, total_minor) values ('SR-BAD',$1,'USD',1000,100,0,1)", [userId]),
      ).rejects.toThrow(/orders_total_chk/);
    });

    it("rejects a malformed currency", async () => {
      await expect(mkOrder("usd")).rejects.toThrow(/currency_fmt_chk/);
    });

    it("rejects a payment intent / payment in another currency than the order", async () => {
      await expect(mkPayment(orderId, "EUR")).rejects.toThrow(/order_currency_fk/);
    });

    it("rejects an order item with a wrong line total or currency", async () => {
      const d = (
        await client.query(
          "insert into deliveries (order_id, ref, address_snapshot, country_code, delivery_date, currency, tracking_token_hash) values ($1,'D-1','{}','IR','2030-01-01','USD','h1') returning id",
          [orderId],
        )
      ).rows[0].id;
      await expect(
        client.query("insert into deliveries (order_id, ref, address_snapshot, country_code, delivery_date, currency, tracking_token_hash) values ($1,'D-2','{}','IR','2030-01-01','EUR','h2')", [orderId]),
      ).rejects.toThrow(/order_currency_fk/);
      const v = (await client.query("insert into products (slug) values ('p1') returning id")).rows[0].id;
      const variant = (await client.query("insert into product_variants (product_id, sku) values ($1,'sku1') returning id", [v])).rows[0].id;
      const ins = (total: number, cur = "USD") =>
        client.query(
          "insert into order_items (order_id, delivery_id, variant_id, name_snapshot, unit, price_list_version, qty, unit_price_minor, line_total_minor, currency) values ($1,$2,$3,'{}','kg',1,2,300,$4,$5)",
          [orderId, d, variant, total, cur],
        );
      await expect(ins(599)).rejects.toThrow(/line_total_chk/);
      await expect(ins(600, "EUR")).rejects.toThrow(/order_currency_fk/);
      await expect(ins(600)).resolves.toBeTruthy();
    });

    it("rejects over-refund and allows refunds up to the payment amount", async () => {
      await expect(refund(paymentId, orderId, 1101)).rejects.toThrow(/exceed payment amount/);
      await expect(refund(paymentId, orderId, 1000)).resolves.toBeTruthy();
      await expect(refund(paymentId, orderId, 101)).rejects.toThrow(/exceed payment amount/);
      await expect(refund(paymentId, orderId, 100)).resolves.toBeTruthy();
      await expect(refund(paymentId, orderId, 500, { state: "failed" })).resolves.toBeTruthy();
    });

    it("rejects a refund for another order and re-checks the cap when a failed refund flips back", async () => {
      const o = await mkOrder();
      const p = await mkPayment(o);
      const other = await mkOrder();
      await expect(refund(p, other, 10)).rejects.toThrow(/does not match payment order/);
      await expect(refund(p, o, 1100)).resolves.toBeTruthy();
      const failed = (await refund(p, o, 50, { state: "failed" })).rows[0].id;
      await expect(client.query("update refunds set state = 'succeeded' where id = $1", [failed])).rejects.toThrow(
        /exceed payment amount/,
      );
    });

    it("keeps a payment's identity and amount immutable", async () => {
      const o = await mkOrder();
      const p = await mkPayment(o);
      await expect(client.query("update payments set amount_minor = 1 where id = $1", [p])).rejects.toThrow(/immutable/);
      await expect(client.query("update payments set order_id = $2 where id = $1", [p, await mkOrder()])).rejects.toThrow(
        /immutable/,
      );
      await expect(client.query("update payments set captured_at = now(), raw = '{\"x\":1}' where id = $1", [p])).resolves.toBeTruthy();
    });

    it("rejects a refund currency that differs from the payment", async () => {
      const o = await mkOrder();
      const p = await mkPayment(o);
      await expect(
        client.query("insert into refunds (payment_id, order_id, rail, amount_minor, currency, reason, idempotency_key) values ($1,$2,'fake',1,'EUR','r','ridem-eur')", [p, o]),
      ).rejects.toThrow(/payment_currency_fk/);
    });

    it("enforces unique provider refund ids per rail", async () => {
      const o = await mkOrder();
      const p = await mkPayment(o);
      await refund(p, o, 10, { provider: "re_1" });
      await expect(refund(p, o, 10, { provider: "re_1" })).rejects.toThrow(/refunds_provider_uq/);
      await refund(p, o, 10);
      await expect(refund(p, o, 10)).resolves.toBeTruthy(); // null provider ids may repeat
    });

    it("blocks deleting or truncating orders, payments and refunds", async () => {
      for (const t of ["orders", "payments", "refunds"]) {
        await expect(client.query(`delete from ${t}`)).rejects.toThrow(/cannot be deleted/);
        await expect(client.query(`truncate ${t} cascade`)).rejects.toThrow(/cannot be deleted/);
      }
    });
  });

  it("idempotency keys are scoped per principal", async () => {
    const q = "insert into idempotency_keys (scope, principal_id, key, request_hash, expires_at) values ('checkout',$1,'k1','h', now() + interval '1 day')";
    await client.query(q, ["u1"]);
    await client.query(q, ["u2"]);
    await expect(client.query(q, ["u1"])).rejects.toThrow(/duplicate key/);
  });

  it("actual cost requires a cost currency", async () => {
    await expect(client.query("insert into fulfillment_tasks (delivery_id, actual_cost_minor) values (gen_random_uuid(), 5)")).rejects.toThrow(/cost_currency_chk/);
  });
});
