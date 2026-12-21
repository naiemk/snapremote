import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, countries, createDb, deliveries, journalEntries, journalLines, ledgerAccounts, orders, runMigrations, users, wallets } from "@snapremote/db";
import { ROLE_PERMISSIONS } from "@snapremote/schemas";
import { inArray } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping CFO dashboard tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});
const available = Boolean(container ?? externalUrl);
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const RUN = Math.random().toString(36).slice(2, 8);
const randCur = () => Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");

type Tile = { key: string; kind: string; value: number; compare: number | null; delta: number | null; deltaBps: number | null; sparkline: { date: string; value: number }[] };
const parse = (csv: string) => csv.trim().split("\r\n").map((l) => l.split(","));

describe.skipIf(!available)("CFO dashboard and exports", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let userId: string;
  let seq = 0;
  const U = randCur();

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: true, rateLimit: false, rails: new Rails([new FakeRail({ webhookSecret: "fake-secret" })], "fake") });
    const [u] = await db.insert(users).values({ email: `dash-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com` }).returning();
    userId = u!.id;

    // Previous window 2025-03-01..03-10: one order, revenue 1000, COGS 600.
    // Current window 2025-03-11..03-20: two orders, revenue 2500 + 1500, COGS 800 + 400, payment fee 100.
    const d1 = await delivered(1_000);
    const d2 = await delivered(2_500);
    const d3 = await delivered(1_500);
    await post("2025-03-10T08:00:00Z", { type: "delivery", id: d1 }, [["2010", 1_000n, 0n], ["4000", 0n, 900n], ["4010", 0n, 100n]]);
    await post("2025-03-10T09:00:00Z", { type: "cogs", id: d1 }, [["5000", 600n, 0n], ["1300", 0n, 600n]]);
    await post("2025-03-15T08:00:00Z", { type: "delivery", id: d2 }, [["2010", 2_500n, 0n], ["4000", 0n, 2_000n], ["4010", 0n, 500n]]);
    await post("2025-03-15T09:00:00Z", { type: "cogs", id: d2 }, [["5000", 800n, 0n], ["1300", 0n, 800n]]);
    await post("2025-03-16T08:00:00Z", { type: "delivery", id: d3 }, [["2010", 1_500n, 0n], ["4000", 0n, 1_500n]]);
    await post("2025-03-16T09:00:00Z", { type: "cogs", id: d3 }, [["5000", 400n, 0n], ["1300", 0n, 400n]]);
    await post("2025-03-16T10:00:00Z", { type: "payment", id: `fee-${RUN}` }, [["6010", 100n, 0n], ["1005", 0n, 100n]]);
    // Wallet top-up of 5000 for the buyer, mirrored in the wallets table.
    await post("2025-03-05T08:00:00Z", { type: "wallet", id: `top-${RUN}` }, [["1005", 5_000n, 0n], ["2000", 0n, 5_000n]]);
    await db.insert(wallets).values({ userId, currency: U, balanceMinor: 5_000n });
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  async function post(at: string, source: { type: string; id: string }, lines: [string, bigint, bigint][]) {
    const accts = await db.select().from(ledgerAccounts).where(inArray(ledgerAccounts.code, lines.map((l) => l[0])));
    await db.transaction(async (tx) => {
      const [e] = await tx.insert(journalEntries).values({ postingKey: `dash-test:${RUN}:${at}:${source.id}`, sourceType: source.type, sourceId: source.id, postedAt: new Date(at) }).returning();
      await tx.insert(journalLines).values(lines.map(([code, debitMinor, creditMinor]) => ({ entryId: e!.id, accountId: accts.find((a) => a.code === code)!.id, debitMinor, creditMinor, currency: U })));
    });
  }
  async function delivered(total: number) {
    await db.insert(countries).values({ code: "ZZ", addressSchema: {} }).onConflictDoNothing();
    const [o] = await db.insert(orders).values({ ref: `SR-D-${Date.now()}-${++seq}`, userId, currency: U, subtotalMinor: BigInt(total), totalMinor: BigInt(total) }).returning();
    const [d] = await db.insert(deliveries).values({ orderId: o!.id, ref: `DD-${Date.now()}-${++seq}`, addressSnapshot: {}, countryCode: "ZZ", deliveryDate: "2025-03-01", deliveryFeeMinor: 0n, currency: U, trackingTokenHash: `d${seq}${Date.now()}` }).returning();
    return d!.id;
  }
  async function token(scopes: readonly string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes: [...scopes] });
    return t.token;
  }
  const fin = () => token(ROLE_PERMISSIONS.finance);
  const dash = async (q = "") => {
    const r = await app.inject({ url: `/v1/finance/dashboard?period=custom&from=2025-03-11&to=2025-03-20&currency=${U}${q}`, headers: bearer(await fin()) });
    expect(r.statusCode).toBe(200);
    return r.json();
  };

  it("computes exact tiles and compare deltas from the ledger", async () => {
    const d = await dash();
    const tile = (k: string) => (d.tiles as Tile[]).find((t) => t.key === k)!;
    expect(d.compare).toMatchObject({ from: "2025-03-01", to: "2025-03-10" });
    expect(tile("net_revenue")).toMatchObject({ value: 4_000, compare: 1_000, delta: 3_000, deltaBps: 30_000 });
    expect(tile("orders_delivered")).toMatchObject({ value: 2, compare: 1, delta: 1 });
    expect(tile("aov")).toMatchObject({ value: 2_000, compare: 1_000 });
    expect(tile("gross_margin_pct")).toMatchObject({ value: 7_000, compare: 4_000, delta: 3_000 });
    expect(tile("contribution_per_order")).toMatchObject({ value: 1_350, compare: 400 });
    expect(tile("wallet_liability").value).toBe(5_000);
    expect(tile("open_disputes").value).toBe(0);
    expect(d.disputesTracked).toBe(true);
    expect(tile("net_revenue").sparkline).toHaveLength(10);
    expect(d.waterfall.contributionMinor).toBe(1_350);
    expect(d.weekly.reduce((s: number, w: { revenueMinor: number }) => s + w.revenueMinor, 0)).toBe(4_000);
    expect(d.deferredAgeing.map((a: { bucket: string }) => a.bucket)).toEqual(["0-2", "3-7", "8-14", "15+"]);
  });

  it("compare none omits comparison values", async () => {
    const d = await dash("&compare=none");
    expect(d.compare).toBeNull();
    expect((d.tiles as Tile[]).find((t) => t.key === "net_revenue")).toMatchObject({ value: 4_000, compare: null, delta: null });
  });

  it("query_metric uses the same module and gives the same numbers", async () => {
    const t = await fin();
    const r = await app.inject({ url: "/v1/reports/metrics/net_revenue_minor?from=2025-03-11&to=2025-03-20", headers: bearer(t) });
    expect(r.statusCode).toBe(200);
    expect(r.json().total.find((x: { currency: string }) => x.currency === U).value).toBe(4_000);
    const g = await app.inject({ url: "/v1/reports/metrics/gross_margin_minor?from=2025-03-11&to=2025-03-20", headers: bearer(t) });
    expect(g.json().total.find((x: { currency: string }) => x.currency === U).value).toBe(2_800);
  });

  it("trial balance CSV nets to zero and wallet liability CSV reconciles to account 2000", async () => {
    const t = await fin();
    const tb = await app.inject({ url: `/v1/reports/export/trial_balance?currency=${U}`, headers: bearer(t) });
    expect(tb.statusCode).toBe(200);
    expect(tb.json().contentType).toBe("text/csv");
    const total = parse(tb.json().csv).find((r) => r[0] === U && r[1] === "TOTAL")!;
    expect(total[4]).toBe(total[5]);
    expect(Number(total[4])).toBeGreaterThan(0);

    const wl = await app.inject({ url: `/v1/reports/export/wallet_liability?currency=${U}`, headers: bearer(t) });
    const rows = parse(wl.json().csv).filter((r) => r[0] === U);
    expect(rows.find((r) => r[1] === "TOTAL")![3]).toBe("5000");
    expect(rows.find((r) => r[1] === "LEDGER_2000")![3]).toBe("5000");
    expect(rows.find((r) => r[1] === "DIFFERENCE")![3]).toBe("0");

    const bs = await app.inject({ url: `/v1/reports/export/balance_sheet?currency=${U}&asOf=2025-03-31`, headers: bearer(t) });
    expect(parse(bs.json().csv).find((r) => r[0] === U && r[1] === "check_assets_minus_liabilities_and_equity")![4]).toBe("0");
  });

  it("pnl by month and sales register export", async () => {
    const t = await fin();
    const p = await app.inject({ url: `/v1/reports/export/pnl_by_month?currency=${U}&from=2025-03-01&to=2025-03-31`, headers: bearer(t) });
    const head = parse(p.json().csv)[0]!;
    const row = parse(p.json().csv).find((r) => r[1] === U)!;
    expect(row[0]).toBe("2025-03");
    expect(row[head.indexOf("net_revenue_minor")]).toBe("5000");
    expect(row[head.indexOf("gross_margin_minor")]).toBe("3200");
    const s = await app.inject({ url: `/v1/reports/export/sales_register?currency=${U}&from=2025-01-01&to=2025-12-31`, headers: bearer(t) });
    expect(s.statusCode).toBe(200);
    expect(parse(s.json().csv)[0]![0]).toBe("order_ref");
  });

  it("is finance-only: buyer, ops and anonymous are refused", async () => {
    const ops = await token(ROLE_PERMISSIONS.ops);
    const none = await token([]);
    for (const url of ["/v1/finance/dashboard", "/v1/reports/export/trial_balance"]) {
      expect((await app.inject({ url, headers: bearer(ops) })).statusCode).toBe(403);
      expect((await app.inject({ url, headers: bearer(none) })).statusCode).toBe(403);
      expect((await app.inject({ url })).statusCode).toBe(401);
    }
  });
});
