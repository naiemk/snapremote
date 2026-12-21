import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { alerts, apiTokens, createDb, journalEntries, manualEntries, runMigrations, wallets, users } from "@snapremote/db";
import { createHmac } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { setProcessorBalanceSource } from "../src/finance/reconcile.js";
import { evaluateAlerts } from "../src/alerts/engine.js";
import { generateToken } from "../src/auth/tokens.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping fin-controls tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}

const BASE = "http://localhost:3000";
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secretB32: string): string {
  let bits = "";
  for (const ch of secretB32.replace(/=+$/, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  setProcessorBalanceSource(null);
  await container?.stop();
});

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("reconciliation, period close and manual entries", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let admin: Record<string, string>;
  let fin1: Record<string, string>;
  let fin2: Record<string, string>;
  let fin3: Record<string, string>;
  let fin4: Record<string, string>;
  let ops: Record<string, string>;
  let buyer: Record<string, string>;
  let seq = 0;
  const RUN = Date.now().toString(36);
  const key = () => `k-${RUN}-${++seq}`;

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const call = (method: "GET" | "POST", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });

  async function staffSession(email: string, roles: string[], bootstrap: Record<string, string>) {
    const pw = "correct-horse-battery";
    expect((await call("POST", "/v1/admin/staff", bootstrap, { email, roles, password: pw })).statusCode).toBe(200);
    const c1 = cookiesOf(await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw }));
    const enable = await call("POST", "/v1/auth/two-factor/enable", { cookie: c1 }, { password: pw });
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    expect((await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: c1 }, { code: totp(secret) })).statusCode).toBe(200);
    const second = await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw });
    const done = await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: cookiesOf(second) }, { code: totp(secret) });
    expect(done.statusCode).toBe(200);
    return { cookie: cookiesOf(done) };
  }

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const a = new pg.Client({ connectionString: externalUrl });
      await a.connect();
      await a.query(`create database fin_${RUN}`);
      await a.end();
      const u = new URL(externalUrl);
      u.pathname = `/fin_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false });
    expect(await seedBootstrapAdmin(db, `admin-${RUN}@example.com`, "correct-horse-battery")).toBe("created");
    const pw = "correct-horse-battery";
    const first = cookiesOf(await call("POST", "/v1/auth/sign-in/email", {}, { email: `admin-${RUN}@example.com`, password: pw }));
    const enable = await call("POST", "/v1/auth/two-factor/enable", { cookie: first }, { password: pw });
    const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
    expect((await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: first }, { code: totp(secret) })).statusCode).toBe(200);
    const second = await call("POST", "/v1/auth/sign-in/email", {}, { email: `admin-${RUN}@example.com`, password: pw });
    const done = await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: cookiesOf(second) }, { code: totp(secret) });
    admin = { cookie: cookiesOf(done) };
    fin1 = await staffSession(`fin1-${RUN}@example.com`, ["finance"], admin);
    fin2 = await staffSession(`fin2-${RUN}@example.com`, ["finance"], admin);
    fin3 = await staffSession(`fin3-${RUN}@example.com`, ["finance"], admin);
    fin4 = await staffSession(`fin4-${RUN}@example.com`, ["finance"], admin);
    ops = await staffSession(`ops-${RUN}@example.com`, ["ops"], admin);
    const email = `buyer-${RUN}@example.com`;
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    buyer = { cookie: cookiesOf(await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } })) };
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  const run = (who: Record<string, string>, k = key()) => call("POST", "/v1/ledger/reconciliation/runs", who, { idempotencyKey: k });
  const propose = (who: Record<string, string>, amount: number, extra: Json = {}) =>
    call("POST", "/v1/ledger/manual-entries", who, {
      currency: "USD", memo: "test adjustment", idempotencyKey: key(),
      lines: [{ account: "1010", debitMinor: amount }, { account: "3000", creditMinor: amount }], ...extra,
    });

  it("an ok run stores a row with all checks passing and raises no alert", async () => {
    const res = await run(fin1);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.run.status).toBe("ok");
    expect(body.run.mismatches).toBe(0);
    expect(body.run.checks.map((c: Json) => c.check)).toEqual(expect.arrayContaining(["trial_balance"]));
    const list = (await call("GET", "/v1/ledger/reconciliation/runs", fin1)).json();
    expect(list.runs.length).toBeGreaterThan(0);
    const one = await call("GET", `/v1/ledger/reconciliation/runs/${body.run.id}`, fin1);
    expect(one.statusCode).toBe(200);
    expect(one.json().id).toBe(body.run.id);
    expect(await db.select().from(alerts).where(and(like(alerts.dedupKey, "reconciliation:%"), eq(alerts.status, "open")))).toHaveLength(0);
  });

  it("replaying an Idempotency-Key returns the same run", async () => {
    const k = key();
    const a = (await run(fin1, k)).json();
    const b = (await run(fin1, k)).json();
    expect(b.replayed).toBe(true);
    expect(b.run.id).toBe(a.run.id);
  });

  it("a wallet balance without ledger backing gives a mismatch row and a critical alert; a clean run resolves it", async () => {
    const [u] = await db.select().from(users).where(eq(users.email, `buyer-${RUN}@example.com`));
    const [w] = await db.insert(wallets).values({ userId: u!.id, currency: "USD", balanceMinor: 500n }).returning();
    const res = await run(fin1);
    const body = res.json();
    expect(body.run.status).toBe("mismatch");
    const bad = body.run.checks.find((c: Json) => c.check === "wallet_vs_ledger" && c.currency === "USD");
    expect(bad.ok).toBe(false);
    expect(bad.diffMinor).toBe(500);
    const open = await db.select().from(alerts).where(and(eq(alerts.rule, "reconciliation"), eq(alerts.status, "open")));
    expect(open.some((a) => a.dedupKey === "reconciliation:wallet_vs_ledger:USD")).toBe(true);
    expect(open.every((a) => a.severity === "critical")).toBe(true);

    await db.delete(wallets).where(eq(wallets.id, w!.id));
    expect((await run(fin1)).json().run.status).toBe("ok");
    expect(await db.select().from(alerts).where(and(eq(alerts.rule, "reconciliation"), eq(alerts.status, "open")))).toHaveLength(0);
  });

  it("a processor balance that disagrees with the ledger is a mismatch", async () => {
    setProcessorBalanceSource({ balances: async () => [{ rail: "fake", currency: "USD", balanceMinor: 12345n }] });
    try {
      const body = (await run(fin1)).json();
      expect(body.run.status).toBe("mismatch");
      expect(body.run.checks.find((c: Json) => c.check === "processor_vs_ledger" && c.currency === "USD").ok).toBe(false);
    } finally {
      setProcessorBalanceSource(null);
    }
    expect((await run(fin1)).json().run.status).toBe("ok");
  });

  it("a manual entry at or under the threshold posts immediately, balanced and audited", async () => {
    const res = await propose(fin1, 50_000);
    expect(res.statusCode).toBe(200);
    const e = res.json().entry;
    expect(e.state).toBe("posted");
    expect(e.journalEntryId).toBeTruthy();
    const lines = (await db.execute(sql`select sum(debit_minor)::text d, sum(credit_minor)::text c from journal_lines where entry_id = ${e.journalEntryId}`)).rows[0] as Json;
    expect(lines.d).toBe("50000");
    expect(lines.c).toBe("50000");
    const audit = await db.execute(sql`select 1 from audit_log where action = 'ledger.manual_entry_propose' and entity_id = ${e.id}`);
    expect(audit.rows).toHaveLength(1);
    expect((await run(fin1)).json().run.status).toBe("ok");
  });

  it("a manual entry over the threshold waits for a different finance approver", async () => {
    const e = (await propose(fin1, 150_000)).json().entry;
    expect(e.state).toBe("pending");
    expect(e.journalEntryId).toBeNull();

    const self = await call("POST", `/v1/ledger/manual-entries/${e.id}/approve`, fin1, { idempotencyKey: key() });
    expect(self.statusCode).toBe(403);
    expect(self.json().error?.code ?? self.json().code).toBe("second_approver_required");

    const k = key();
    const ok = await call("POST", `/v1/ledger/manual-entries/${e.id}/approve`, fin2, { idempotencyKey: k });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().entry.state).toBe("posted");
    expect(ok.json().entry.approvedBy).not.toBe(ok.json().entry.proposedBy);
    const again = await call("POST", `/v1/ledger/manual-entries/${e.id}/approve`, fin2, { idempotencyKey: k });
    expect(again.json().replayed).toBe(true);
    expect((await db.select().from(journalEntries).where(eq(journalEntries.sourceId, e.id)))).toHaveLength(1);
    const pending = (await call("GET", "/v1/ledger/manual-entries?state=pending", fin1)).json();
    expect(pending.entries.find((x: Json) => x.id === e.id)).toBeUndefined();
  });

  async function tokenFor(email: string) {
    const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "agent", prefix: t.prefix, tokenHash: t.hash, scopes: ["ledger:write", "ledger:read"], createdBy: u!.id });
    return { authorization: `Bearer ${t.token}` };
  }

  it("a token-proposed entry is always pending, and its creator cannot approve it through the user account", async () => {
    const agent = await tokenFor(`fin1-${RUN}@example.com`);
    const e = (await propose(agent, 100)).json().entry;
    expect(e.state).toBe("pending");
    const [u] = await db.select().from(users).where(eq(users.email, `fin1-${RUN}@example.com`)).limit(1);
    expect(e.proposedByUser).toBe(u!.id);
    expect(e.proposedBy).not.toBe(u!.id);
    const self = await call("POST", `/v1/ledger/manual-entries/${e.id}/approve`, fin1, { idempotencyKey: key() });
    expect(self.statusCode).toBe(403);
    await expect(db.update(manualEntries).set({ approvedBy: u!.id }).where(eq(manualEntries.id, e.id))).rejects.toThrow();
    const ok = await call("POST", `/v1/ledger/manual-entries/${e.id}/approve`, fin2, { idempotencyKey: key() });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().entry.state).toBe("posted");
  });

  it("splitting under the threshold does not avoid approval (24h sum per owner and currency)", async () => {
    expect((await propose(fin4, 60_000)).json().entry.state).toBe("posted");
    expect((await propose(fin4, 30_000)).json().entry.state).toBe("posted");
    const third = (await propose(fin4, 30_000)).json().entry;
    expect(third.state).toBe("pending");
    // another owner is unaffected
    expect((await propose(fin2, 30_000)).json().entry.state).toBe("posted");
  });

  it("a pending entry can be rejected by a different finance user, not by its proposer; rejected entries cannot be approved", async () => {
    const e = (await propose(fin1, 150_000)).json().entry;
    expect((await call("POST", `/v1/ledger/manual-entries/${e.id}/reject`, fin1, { idempotencyKey: key() })).statusCode).toBe(403);
    const k = key();
    const rej = await call("POST", `/v1/ledger/manual-entries/${e.id}/reject`, fin2, { idempotencyKey: k });
    expect(rej.statusCode).toBe(200);
    expect(rej.json().entry.state).toBe("rejected");
    expect((await call("POST", `/v1/ledger/manual-entries/${e.id}/reject`, fin2, { idempotencyKey: k })).json().replayed).toBe(true);
    expect((await call("POST", `/v1/ledger/manual-entries/${e.id}/approve`, fin2, { idempotencyKey: key() })).statusCode).toBe(409);
    expect((await call("POST", `/v1/ledger/manual-entries/${e.id}/reject`, buyer, { idempotencyKey: key() })).statusCode).toBe(403);
  });

  it("the default processor source gives a skipped check, a real one an ok check; skipped never fails the run", async () => {
    const def = (await run(fin1)).json().run;
    expect(def.status).toBe("ok");
    const proc = def.checks.find((c: Json) => c.check === "processor_vs_ledger" && c.currency === "USD");
    expect(proc.status).toBe("skipped");
    expect(proc.ok).toBe(true);
    setProcessorBalanceSource({ balances: async () => [] });
    try {
      const real = (await run(fin1)).json().run;
      expect(real.checks.find((c: Json) => c.check === "processor_vs_ledger" && c.currency === "USD").status).toBe("ok");
    } finally {
      setProcessorBalanceSource(null);
    }
  });

  it("raises a critical alert when no reconciliation ran in the last 26 hours", async () => {
    await run(fin1);
    await evaluateAlerts(db, { force: true });
    expect(await db.select().from(alerts).where(and(eq(alerts.dedupKey, "reconciliation:stale"), eq(alerts.status, "open")))).toHaveLength(0);
    await evaluateAlerts(db, { force: true, now: new Date(Date.now() + 27 * 3600_000) });
    const [a] = await db.select().from(alerts).where(and(eq(alerts.dedupKey, "reconciliation:stale"), eq(alerts.status, "open")));
    expect(a?.severity).toBe("critical");
    await run(fin1);
    await evaluateAlerts(db, { force: true });
  });

  it("the DB refuses an approver equal to the proposer", async () => {
    const e = (await propose(fin1, 150_000)).json().entry;
    await expect(db.update(manualEntries).set({ approvedBy: e.proposedByUser }).where(eq(manualEntries.id, e.id))).rejects.toThrow();
  });

  it("an unbalanced or unknown-account entry is rejected", async () => {
    const bad = await propose(fin1, 100, { lines: [{ account: "1010", debitMinor: 100 }, { account: "3000", creditMinor: 90 }] });
    expect(bad.statusCode).toBe(422);
    expect(JSON.stringify(bad.json())).toContain("unbalanced_entry");
    const unknown = await propose(fin1, 100, { lines: [{ account: "9999", debitMinor: 100 }, { account: "3000", creditMinor: 100 }] });
    expect(unknown.statusCode).toBe(422);
  });

  it("buyers and ops get 403 on every finance control", async () => {
    for (const who of [buyer, ops]) {
      expect((await run(who)).statusCode).toBe(403);
      expect((await call("GET", "/v1/ledger/reconciliation/runs", who)).statusCode).toBe(403);
      expect((await propose(who, 100)).statusCode).toBe(403);
      expect((await call("GET", "/v1/ledger/periods", who)).statusCode).toBe(403);
      expect((await call("POST", "/v1/ledger/periods/close", who, { periodEnd: "2020-01-31", idempotencyKey: key() })).statusCode).toBe(403);
    }
  });

  it("a finance staff member can close a period", async () => {
    const body = { periodEnd: new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10), idempotencyKey: key() };
    expect((await call("POST", "/v1/ledger/periods/close", fin1, body)).statusCode).toBe(200);
  });

  it("a closed period rejects back-dated journal inserts; corrections post in the open period", async () => {
    const end = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    const res = await call("POST", "/v1/ledger/periods/close", admin, { periodEnd: end, note: "month end", idempotencyKey: key() });
    expect(res.statusCode).toBe(200);
    expect(res.json().period.periodEnd).toBe(end);
    expect((await call("GET", "/v1/ledger/periods", fin1)).json().periods[0].periodEnd).toBe(end);

    const old = new Date(Date.now() - 4 * 86400000).toISOString();
    await expect(
      db.insert(journalEntries).values({ postingKey: `backdated-${RUN}`, sourceType: "test", sourceId: "x", memo: "late", postedAt: new Date(old) }),
    ).rejects.toThrow();
    // earlier or same close is refused; a correction posted now lands in the open period
    const earlier = await call("POST", "/v1/ledger/periods/close", admin, { periodEnd: new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10), idempotencyKey: key() });
    expect(earlier.statusCode).toBe(409);
    expect((await propose(fin3, 100)).json().entry.state).toBe("posted");
    // the future cannot be closed
    const future = await call("POST", "/v1/ledger/periods/close", admin, { periodEnd: new Date(Date.now() + 86400000).toISOString().slice(0, 10), idempotencyKey: key() });
    expect(future.statusCode).toBe(422);
  });
});
