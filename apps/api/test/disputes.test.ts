import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { delegateCreator } from "./delegate.js";
import { alerts, apiTokens, auditLog, createDb, disputes, disputeEvidence, media, orders, runMigrations, users } from "@snapremote/db";
import { HUMAN_ONLY_SCOPES } from "@snapremote/schemas";
import { and, eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { evaluateAlerts } from "../src/alerts/engine.js";
import { Rails } from "../src/payments/rails.js";
import { capturePayment, createPaymentIntent, refundPayment } from "../src/payments/service.js";
import { issueWalletCredit } from "../src/wallet/service.js";
import { seedBootstrapAdmin } from "../src/seed.js";
import { createHmac } from "node:crypto";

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
const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping dispute tests:", (err as Error).message);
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

describe.skipIf(!available)("disputes", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let rails: Rails;
  let userId: string;
  let seq = 0;

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    rails = new Rails([new FakeRail({ webhookSecret: "fake-secret" })], "fake");
    app = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: true, rateLimit: false, rails });
    const [u] = await db.insert(users).values({ email: `disputes-${RUN}@example.com` }).returning();
    userId = u!.id;
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  async function paid(total: number) {
    const [o] = await db.insert(orders).values({ ref: `SR-DP-${RUN}-${++seq}`, userId, currency: "EUR", subtotalMinor: BigInt(total), totalMinor: BigInt(total) }).returning();
    const { intent } = await createPaymentIntent(db, rails, { orderId: o!.id });
    return { order: o!, payment: (await capturePayment(db, rails, { intentId: intent.id })).payment! };
  }
  async function token(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, ...(scopes.includes("disputes:decide") ? { createdBy: await delegateCreator(db) } : {}) });
    return t.token;
  }
  const hook = (body: Record<string, unknown>) =>
    app.inject({ method: "POST", url: "/v1/webhooks/fake", headers: { "x-fake-signature": "fake-secret", "content-type": "application/json" }, payload: JSON.stringify({ currency: "EUR", ...body }) });
  const entries = async (disputeId: string) =>
    (await db.execute(sql`select posting_key from journal_entries where posting_key like ${`dispute:${disputeId}:%`} order by posting_key`)).rows.map((r) => (r as { posting_key: string }).posting_key);
  const acct = async (code: string) => {
    const r = (await db.execute(sql`select coalesce(sum(l.debit_minor),0)::text as d, coalesce(sum(l.credit_minor),0)::text as c from journal_lines l join ledger_accounts a on a.id = l.account_id join journal_entries e on e.id = l.entry_id where a.code = ${code} and e.posting_key like 'dispute:%'`)).rows[0] as { d: string; c: string };
    return BigInt(r.d) - BigInt(r.c);
  };
  async function openDispute(total: number, extra: Record<string, unknown> = {}) {
    const { order, payment } = await paid(total);
    const disputeId = `D-${RUN}-${++seq}`;
    const res = await hook({ id: `evt-open-${disputeId}`, type: "dispute_opened", disputeId, providerPaymentId: payment.providerPaymentId, amountMinor: String(total), reason: "item_not_received", responseDueAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), ...extra });
    expect(res.statusCode).toBe(200);
    const [d] = await db.select().from(disputes).where(eq(disputes.providerDisputeId, disputeId));
    return { order, payment, disputeId, dispute: d! };
  }
  const post = (t: string, url: string, payload: Record<string, unknown>) => app.inject({ method: "POST", url, headers: bearer(t), payload });

  it("a dispute-opened webhook creates the dispute and holds the funds in one balanced entry", async () => {
    const { dispute, payment, order } = await openDispute(4_000);
    expect(dispute.state).toBe("open");
    expect(dispute.paymentId).toBe(payment.id);
    expect(dispute.orderId).toBe(order.id);
    expect(dispute.amountMinor).toBe(4_000n);
    expect(await entries(dispute.id)).toEqual([`dispute:${dispute.id}:hold`]);
    const [a] = await db.select().from(auditLog).where(and(eq(auditLog.entityType, "dispute"), eq(auditLog.entityId, dispute.id)));
    expect(a?.action).toBe("dispute.opened");
  });

  it("a redelivered opened webhook changes nothing", async () => {
    const { dispute, disputeId, payment } = await openDispute(1_500);
    const again = await hook({ id: `evt-open-${disputeId}`, type: "dispute_opened", disputeId, providerPaymentId: payment.providerPaymentId, amountMinor: "1500", reason: "item_not_received", responseDueAt: dispute.responseDueAt!.toISOString() });
    expect(again.statusCode).toBe(200);
    expect(await entries(dispute.id)).toHaveLength(1);
    expect(await db.select().from(disputes).where(eq(disputes.providerDisputeId, disputeId))).toHaveLength(1);
  });

  it("a fee on open posts its own entry", async () => {
    const { dispute } = await openDispute(2_000, { feeMinor: "150" });
    expect(await entries(dispute.id)).toEqual([`dispute:${dispute.id}:fee`, `dispute:${dispute.id}:hold`]);
  });

  it("won releases the hold; lost writes it off; both replay safely", async () => {
    const won = await openDispute(3_000);
    const r1 = await hook({ id: `evt-won-${won.disputeId}`, type: "dispute_won", disputeId: won.disputeId, amountMinor: "3000" });
    expect(r1.statusCode).toBe(200);
    await hook({ id: `evt-won-again-${won.disputeId}`, type: "dispute_won", disputeId: won.disputeId, amountMinor: "3000" });
    expect((await db.select().from(disputes).where(eq(disputes.id, won.dispute.id)))[0]!.state).toBe("won");
    expect(await entries(won.dispute.id)).toEqual([`dispute:${won.dispute.id}:hold`, `dispute:${won.dispute.id}:release`]);

    const lost = await openDispute(2_500);
    await hook({ id: `evt-lost-${lost.disputeId}`, type: "dispute_lost", disputeId: lost.disputeId, amountMinor: "2500" });
    await hook({ id: `evt-lost-2-${lost.disputeId}`, type: "dispute_lost", disputeId: lost.disputeId, amountMinor: "2500" });
    const [row] = await db.select().from(disputes).where(eq(disputes.id, lost.dispute.id));
    expect(row!.state).toBe("lost");
    expect(row!.resolvedAt).not.toBeNull();
    expect(await entries(lost.dispute.id)).toEqual([`dispute:${lost.dispute.id}:hold`, `dispute:${lost.dispute.id}:loss`]);
    // 6015 holds the loss, 1400 nets to zero for the resolved dispute.
    const bal = (await db.execute(sql`select coalesce(sum(l.debit_minor - l.credit_minor),0)::text as v from journal_lines l join ledger_accounts a on a.id = l.account_id join journal_entries e on e.id = l.entry_id where a.code = '1400' and e.posting_key like ${`dispute:${lost.dispute.id}:%`}`)).rows[0] as { v: string };
    expect(bal.v).toBe("0");
    expect(await acct("6015")).toBeGreaterThanOrEqual(2_500n);
  });

  it("a resolution arriving first still creates the dispute", async () => {
    const { payment } = await paid(1_100);
    const disputeId = `D-${RUN}-early-${++seq}`;
    await hook({ id: `evt-early-${disputeId}`, type: "dispute_lost", disputeId, providerPaymentId: payment.providerPaymentId, amountMinor: "1100" });
    const [row] = await db.select().from(disputes).where(eq(disputes.providerDisputeId, disputeId));
    expect(row!.state).toBe("lost");
    expect(await entries(row!.id)).toEqual([`dispute:${row!.id}:hold`, `dispute:${row!.id}:loss`]);
  });

  it("lists and reads disputes with the evidence pack; scopes are enforced", async () => {
    const { dispute, order } = await openDispute(1_800);
    const reader = await token(["disputes:read"]);
    const list = await app.inject({ method: "GET", url: "/v1/disputes?state=open", headers: bearer(reader) });
    expect(list.statusCode).toBe(200);
    expect(list.json().disputes.some((d: { id: string }) => d.id === dispute.id)).toBe(true);
    const one = await app.inject({ method: "GET", url: `/v1/disputes/${dispute.id}`, headers: bearer(reader) });
    expect(one.statusCode).toBe(200);
    expect(one.json().dispute).toMatchObject({ amountMinor: 1_800, state: "open", orderNumber: order.ref });
    expect(one.json().pack.payment.amountMinor).toBe(1_800);
    const none = await token(["orders:read"]);
    expect((await app.inject({ method: "GET", url: "/v1/disputes", headers: bearer(none) })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/v1/disputes" })).statusCode).toBe(401);
  });

  it("evidence is added idempotently, audited, and submitting moves the state once", async () => {
    const { dispute } = await openDispute(1_600);
    const w = await token(["disputes:write", "disputes:read"]);
    const noEvidence = await post(w, `/v1/disputes/${dispute.id}/submit`, { idempotencyKey: `sub-none-${RUN}` });
    expect(noEvidence.statusCode).toBe(422);
    const [m] = await db.insert(media).values({ path: `dispute/${RUN}.jpg`, mime: "image/jpeg" }).returning();
    const body = { kind: "pod_photo", mediaId: m!.id, note: "photo at door", idempotencyKey: `ev-${RUN}-${dispute.id}` };
    const a = await post(w, `/v1/disputes/${dispute.id}/evidence`, body);
    expect(a.statusCode).toBe(200);
    expect(a.json().replayed).toBe(false);
    const b = await post(w, `/v1/disputes/${dispute.id}/evidence`, body);
    expect(b.json()).toMatchObject({ replayed: true });
    expect(b.json().evidence.id).toBe(a.json().evidence.id);
    expect((await post(w, `/v1/disputes/${dispute.id}/evidence`, { kind: "other", idempotencyKey: `ev-empty-${RUN}` })).statusCode).toBe(400);
    expect((await post(w, `/v1/disputes/${dispute.id}/evidence`, { kind: "other", note: "x", mediaId: "00000000-0000-4000-8000-000000000000", idempotencyKey: `ev-nomedia-${RUN}` })).statusCode).toBe(422);
    const s1 = await post(w, `/v1/disputes/${dispute.id}/submit`, { idempotencyKey: `sub-${RUN}-${dispute.id}` });
    expect(s1.statusCode).toBe(200);
    expect(s1.json().dispute.state).toBe("evidence_submitted");
    expect(s1.json().dispute.evidenceCount).toBe(1);
    const s2 = await post(w, `/v1/disputes/${dispute.id}/submit`, { idempotencyKey: `sub2-${RUN}-${dispute.id}` });
    expect(s2.json().replayed).toBe(true);
    const acts = (await db.select().from(auditLog).where(and(eq(auditLog.entityType, "dispute"), eq(auditLog.entityId, dispute.id)))).map((r) => r.action).sort();
    expect(acts).toEqual(["dispute.evidence_added", "dispute.evidence_submitted", "dispute.opened"]);
    // After the rail resolves it, evidence is refused.
    await hook({ id: `evt-w-${dispute.id}`, type: "dispute_won", disputeId: dispute.providerDisputeId, amountMinor: "1600" });
    expect((await post(w, `/v1/disputes/${dispute.id}/evidence`, { kind: "other", note: "late", idempotencyKey: `ev-late-${RUN}` })).statusCode).toBe(409);
  });

  let staffP: Promise<string> | undefined;
  const staffCookie = () => (staffP ??= mkStaff());
  async function mkStaff(): Promise<string> {
    const call = (method: "GET" | "POST", url: string, headers: Record<string, string>, payload?: unknown) =>
      app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
    const pw = "correct-horse-battery";
    const signIn = async (email: string) => {
      const c1 = cookiesOf(await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw }));
      const enable = await call("POST", "/v1/auth/two-factor/enable", { cookie: c1 }, { password: pw });
      const secret = new URL(enable.json().totpURI).searchParams.get("secret")!;
      expect((await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: c1 }, { code: totp(secret) })).statusCode).toBe(200);
      const second = await call("POST", "/v1/auth/sign-in/email", {}, { email, password: pw });
      const done = await call("POST", "/v1/auth/two-factor/verify-totp", { cookie: cookiesOf(second) }, { code: totp(secret) });
      expect(done.statusCode).toBe(200);
      return cookiesOf(done);
    };
    await seedBootstrapAdmin(db, `dadmin-${RUN}@example.com`, pw);
    const admin = await signIn(`dadmin-${RUN}@example.com`);
    expect((await call("POST", "/v1/admin/staff", { cookie: admin }, { email: `dfin-${RUN}@example.com`, roles: ["finance"], password: pw })).statusCode).toBe(200);
    return signIn(`dfin-${RUN}@example.com`);
  }
  const hookState = async (id: string) => (await db.select().from(disputes).where(eq(disputes.id, id)))[0]!;

  it("accepting a dispute is a human decision: tokens get 403 human_required, a finance staff session books the loss once", async () => {
    expect(HUMAN_ONLY_SCOPES).toContain("disputes:decide");
    const { dispute } = await openDispute(2_200);
    const agent = await token(["disputes:read", "disputes:write"]);
    expect((await post(agent, `/v1/disputes/${dispute.id}/accept`, { idempotencyKey: `acc-${RUN}-agent` })).statusCode).toBe(403);
    await staffCookie(); // seeds the staff admin that delegates the key below
    const sneaky = await token(["disputes:decide"]); // inserted directly: the token API refuses human-only scopes
    const denied = await post(sneaky, `/v1/disputes/${dispute.id}/accept`, { idempotencyKey: `acc-${RUN}-sneaky` });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error?.code ?? denied.json().code).toBe("human_required");
    expect(await entries(dispute.id)).toEqual([`dispute:${dispute.id}:hold`]);
    const cookie = await staffCookie();
    const acc = (key: string) => app.inject({ method: "POST", url: `/v1/disputes/${dispute.id}/accept`, headers: { origin: BASE, cookie }, payload: { idempotencyKey: key } });
    const a = await acc(`acc-${RUN}-1`);
    expect(a.statusCode).toBe(200);
    expect(a.json().dispute.state).toBe("accepted");
    expect(a.json().dispute.lostMinor).toBe(2_200);
    expect((await acc(`acc-${RUN}-2`)).json().replayed).toBe(true);
    expect(await entries(dispute.id)).toEqual([`dispute:${dispute.id}:hold`, `dispute:${dispute.id}:loss`]);
    // The rail later confirms the loss: nothing more is booked. A win after accepting is a conflict, flagged.
    await hook({ id: `evt-l-${dispute.id}`, type: "dispute_lost", disputeId: dispute.providerDisputeId, amountMinor: "2200" });
    expect(await entries(dispute.id)).toHaveLength(2);
    expect((await hookState(dispute.id)).state).toBe("accepted");
    expect((await hookState(dispute.id)).flag).toBeNull();
    await hook({ id: `evt-w-${dispute.id}`, type: "dispute_won", disputeId: dispute.providerDisputeId, amountMinor: "2200" });
    expect(await entries(dispute.id)).toHaveLength(2);
    expect((await hookState(dispute.id)).flag).toBe("resolution_conflict");
    await evaluateAlerts(db, { force: true });
    const [al] = await db.select().from(alerts).where(and(eq(alerts.dedupKey, `dispute:flagged:${dispute.id}`), eq(alerts.status, "open")));
    expect(al?.severity).toBe("critical");
    expect(al?.rule).toBe("dispute_flagged");
  });

  it("accept racing a won outcome posts only one of loss or release", async () => {
    const staff = await staffCookie();
    for (const mode of ["sequential", "concurrent"] as const) {
      const { dispute } = await openDispute(1_700);
      const accept = () => app.inject({ method: "POST", url: `/v1/disputes/${dispute.id}/accept`, headers: { origin: BASE, cookie: staff }, payload: { idempotencyKey: `race-${RUN}-${dispute.id}` } });
      const won = () => hook({ id: `evt-race-${dispute.id}`, type: "dispute_won", disputeId: dispute.providerDisputeId, amountMinor: "1700" });
      if (mode === "sequential") {
        await won();
        expect((await accept()).statusCode).toBe(409);
      } else {
        await Promise.all([accept(), won()]);
      }
      const keys = await entries(dispute.id);
      const loss = keys.includes(`dispute:${dispute.id}:loss`);
      const release = keys.includes(`dispute:${dispute.id}:release`);
      expect(loss !== release, `${mode}: ${keys.join(",")}`).toBe(true);
    }
  });

  it("a partial loss books the lost part and releases the rest", async () => {
    const { dispute, disputeId } = await openDispute(5_000);
    await hook({ id: `evt-part-${disputeId}`, type: "dispute_lost", disputeId, amountMinor: "5000", lostMinor: "1800" });
    const row = await hookState(dispute.id);
    expect(row.state).toBe("lost");
    expect(row.lostMinor).toBe(1_800n);
    expect(await entries(dispute.id)).toEqual([`dispute:${dispute.id}:hold`, `dispute:${dispute.id}:loss`, `dispute:${dispute.id}:release`]);
    const amt = async (suffix: string) => (await db.execute(sql`select coalesce(sum(l.debit_minor),0)::text as v from journal_lines l join journal_entries e on e.id = l.entry_id where e.posting_key = ${`dispute:${dispute.id}:${suffix}`}`)).rows[0] as { v: string };
    expect((await amt("loss")).v).toBe("1800");
    expect((await amt("release")).v).toBe("3200");
  });

  it("an unknown final outcome is flagged, left open, and raises an alert", async () => {
    const { dispute, disputeId } = await openDispute(1_900);
    await hook({ id: `evt-unk-${disputeId}`, type: "dispute_unknown", disputeId, amountMinor: "1900" });
    const row = await hookState(dispute.id);
    expect(row.state).toBe("open");
    expect(row.flag).toBe("unknown_outcome");
    expect(await entries(dispute.id)).toEqual([`dispute:${dispute.id}:hold`]);
    await evaluateAlerts(db, { force: true });
    expect(await db.select().from(alerts).where(and(eq(alerts.dedupKey, `dispute:flagged:${dispute.id}`), eq(alerts.status, "open")))).toHaveLength(1);
  });

  it("a won outcome that reports a refund is flagged, not booked as a loss", async () => {
    const { dispute, disputeId } = await openDispute(2_100);
    await hook({ id: `evt-wr-${disputeId}`, type: "dispute_won", disputeId, amountMinor: "2100", lostMinor: "900" });
    const row = await hookState(dispute.id);
    expect(row.state).toBe("open");
    expect(row.flag).toBe("won_with_refund");
    expect(await entries(dispute.id)).toEqual([`dispute:${dispute.id}:hold`]);
  });

  it("a critical resolution flag replaces a no_payment warning", async () => {
    const noPay = `D-${RUN}-nopay2-${++seq}`;
    await hook({ id: `evt-${noPay}`, type: "dispute_opened", disputeId: noPay, providerPaymentId: "unknown-pay-2", amountMinor: "800" });
    await hook({ id: `evt-${noPay}-unk`, type: "dispute_unknown", disputeId: noPay, amountMinor: "800" });
    const [np] = await db.select().from(disputes).where(eq(disputes.providerDisputeId, noPay));
    expect(np!.flag).toBe("unknown_outcome");
  });

  it("flags a dispute with no payment, another currency, or more than the payment", async () => {
    const noPay = `D-${RUN}-nopay-${++seq}`;
    await hook({ id: `evt-${noPay}`, type: "dispute_opened", disputeId: noPay, providerPaymentId: "unknown-pay", amountMinor: "700" });
    const [np] = await db.select().from(disputes).where(eq(disputes.providerDisputeId, noPay));
    expect(np!.flag).toBe("no_payment");
    const cur = await openDispute(1_000, { currency: "USD" });
    expect(cur.dispute.flag).toBe("currency_mismatch");
    const { payment } = await paid(1_000);
    const big = `D-${RUN}-big-${++seq}`;
    await hook({ id: `evt-${big}`, type: "dispute_opened", disputeId: big, providerPaymentId: payment.providerPaymentId, amountMinor: "1500" });
    const [bg] = await db.select().from(disputes).where(eq(disputes.providerDisputeId, big));
    expect(bg!.flag).toBe("amount_exceeds_payment");
    await evaluateAlerts(db, { force: true });
    for (const d of [np!, cur.dispute, bg!]) {
      expect(await db.select().from(alerts).where(and(eq(alerts.dedupKey, `dispute:flagged:${d.id}`), eq(alerts.status, "open")))).toHaveLength(1);
    }
  });

  it("blocks refunds and wallet credits on the order while a dispute is open, lost or accepted, and allows them once won", async () => {
    const { order, payment, dispute, disputeId } = await openDispute(3_300);
    const refund = (key: string) => refundPayment(db, rails, { paymentId: payment.id, amountMinor: 100n, reason: "test", idempotencyKey: key });
    const credit = (key: string) => issueWalletCredit(db, { userId, currency: "EUR", amountMinor: 100n, reason: "test", kind: "care", idempotencyKey: key, orderId: order.id, actor: null });
    await expect(refund(`rf-${RUN}-1`)).rejects.toMatchObject({ code: "dispute_blocks_refund" });
    await expect(credit(`cr-${RUN}-1`)).rejects.toMatchObject({ code: "dispute_blocks_refund" });
    await hook({ id: `evt-bl-${disputeId}`, type: "dispute_lost", disputeId, amountMinor: "3300" });
    expect((await hookState(dispute.id)).state).toBe("lost");
    await expect(refund(`rf-${RUN}-2`)).rejects.toMatchObject({ code: "dispute_blocks_refund" });
    const won = await openDispute(3_400);
    await hook({ id: `evt-bw-${won.disputeId}`, type: "dispute_won", disputeId: won.disputeId, amountMinor: "3400" });
    const ok = await refundPayment(db, rails, { paymentId: won.payment.id, amountMinor: 100n, reason: "test", idempotencyKey: `rf-${RUN}-3` });
    expect(ok.replayed).toBe(false);
  });

  it("evidence idempotency keys are scoped to the dispute", async () => {
    const d1 = (await openDispute(1_010)).dispute;
    const d2 = (await openDispute(1_020)).dispute;
    const w = await token(["disputes:write"]);
    const body = { kind: "other", note: "same key", idempotencyKey: `ev-shared-${RUN}` };
    const a = await post(w, `/v1/disputes/${d1.id}/evidence`, body);
    const b = await post(w, `/v1/disputes/${d2.id}/evidence`, body);
    expect(a.json().replayed).toBe(false);
    expect(b.json().replayed).toBe(false);
    expect(b.json().evidence.id).not.toBe(a.json().evidence.id);
    expect(await db.select().from(disputeEvidence).where(eq(disputeEvidence.disputeId, d2.id))).toHaveLength(1);
  });

  it("response-deadline severity is critical only while the dispute is open, not once evidence is submitted", async () => {
    const d = await openDispute(1_030, { responseDueAt: new Date(Date.now() - 3600_000).toISOString() });
    const w = await token(["disputes:write"]);
    await post(w, `/v1/disputes/${d.dispute.id}/evidence`, { kind: "other", note: "x", idempotencyKey: `ev-od-${RUN}` });
    await evaluateAlerts(db, { force: true });
    const key = `dispute:open_deadline:${d.dispute.id}`;
    expect((await db.select().from(alerts).where(and(eq(alerts.dedupKey, key), eq(alerts.status, "open"))))[0]?.severity).toBe("critical");
    await post(w, `/v1/disputes/${d.dispute.id}/submit`, { idempotencyKey: `sub-od-${RUN}` });
    await evaluateAlerts(db, { force: true });
    expect((await db.select().from(alerts).where(and(eq(alerts.dedupKey, key), eq(alerts.status, "open"))))[0]?.severity).toBe("warn");
  });

  it("the CFO dashboard counts open disputes", async () => {
    const { dispute } = await openDispute(1_300);
    const t = await token(["finance:read"]);
    const res = await app.inject({ method: "GET", url: "/v1/finance/dashboard?period=today&compare=none&currency=EUR", headers: bearer(t) });
    expect(res.statusCode).toBe(200);
    {
      const d = res.json();
      expect(d.disputesTracked).toBe(true);
      expect(d.tiles.find((x: { key: string }) => x.key === "open_disputes").value).toBeGreaterThanOrEqual(1);
    }
    expect(dispute.state).toBe("open");
  });

  it("raises a dispute_open_deadline alert, critical once the response is due within 48 hours", async () => {
    const soon = await openDispute(1_400, { responseDueAt: new Date(Date.now() + 20 * 3600_000).toISOString() });
    const later = await openDispute(1_450, { responseDueAt: new Date(Date.now() + 6 * 86_400_000).toISOString() });
    await evaluateAlerts(db, { force: true });
    const [a] = await db.select().from(alerts).where(and(eq(alerts.dedupKey, `dispute:open_deadline:${soon.dispute.id}`), eq(alerts.status, "open")));
    const [b] = await db.select().from(alerts).where(and(eq(alerts.dedupKey, `dispute:open_deadline:${later.dispute.id}`), eq(alerts.status, "open")));
    expect(a?.severity).toBe("critical");
    expect(b?.severity).toBe("warn");
    await hook({ id: `evt-w2-${soon.disputeId}`, type: "dispute_won", disputeId: soon.disputeId, amountMinor: "1400" });
    await evaluateAlerts(db, { force: true });
    expect(await db.select().from(alerts).where(and(eq(alerts.dedupKey, `dispute:open_deadline:${soon.dispute.id}`), eq(alerts.status, "open")))).toHaveLength(0);
  });
});
