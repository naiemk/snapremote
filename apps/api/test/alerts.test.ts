import { delegateCreator } from "./delegate.js";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import {
  apiTokens, auditLog, createDb, deliveryWindows, priceLists, prices, productCountries, productTranslations,
  productVariants, products, runMigrations, staffRoles, users,
} from "@snapremote/db";
import { eq, sql } from "drizzle-orm";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { FakeRail } from "../src/payments/fake.js";
import { Rails } from "../src/payments/rails.js";
import { evaluateAlerts } from "../src/alerts/engine.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping alerts tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}

const BASE = "http://localhost:3000";
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("alerts engine and inbox", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: (() => Promise<void>) | undefined;
  let opsAdmin: Record<string, string>;
  let adminH: Record<string, string>;
  let readOnlyH: Record<string, string>;
  let opsWriteH: Record<string, string>;
  let usArea: string;
  let usWindow: string;
  let cheap: string; // 2500
  let pricey: string; // 7000
  let seq = 0;
  const RUN = Date.now().toString(36);
  let rails: Rails;
  let fake: FakeRail;

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  async function signIn(email: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    const cookie = cookiesOf(ok);
    // Checkout needs the current policies accepted.
    const pols = (await app.inject({ method: "GET", url: "/v1/policies" })).json().policies as { kind: string; version: string }[];
    const acc = await app.inject({ method: "POST", url: "/v1/policies/accept", headers: { origin: BASE, cookie }, payload: { kinds: pols.map((x) => x.kind), versions: Object.fromEntries(pols.map((x) => [x.kind, x.version])) } });
    if (acc.statusCode !== 200) throw new Error(`policy accept failed: ${acc.statusCode} ${acc.body}`);
    return { cookie };
  }
  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, createdBy: await delegateCreator(db) });
    return { authorization: `Bearer ${t.token}` };
  }
  const futureDate = (days = 10) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

  async function addProduct(slug: string, amountMinor: number, countryCode: string) {
    const [p] = await db.insert(products).values({ slug, status: "published", unit: "each" }).returning();
    await db.insert(productTranslations).values({ productId: p!.id, locale: "en", name: slug, approved: true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode, available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `SKU-${slug}`, name: slug, active: true }).returning();
    const [pl] = await db.insert(priceLists).values({ name: `pl-${slug}`, currency: "EUR", countryCode, version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: BigInt(amountMinor), currency: "EUR" });
    return v!.id;
  }

  async function mkArea(country: string, slug: string) {
    const res = await call("POST", "/v1/admin/service-areas", opsAdmin, { countryCode: country, slug, name: { en: slug }, timezone: "UTC" });
    expect(res.statusCode).toBe(200);
    const id = res.json().id as string;
    const days = await call("PUT", `/v1/admin/service-areas/${id}/delivery-days`, opsAdmin, {
      days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, cutoffTime: "23:59", leadDays: 0, active: true })),
    });
    expect(days.statusCode).toBe(200);
    return id;
  }

  /** A buyer with a US recipient and address, plus a cart delivery holding the given variants. */
  async function buyerWithCart(lines: { variantId: string; qty: number }[], country: "US" | "IR" = "US") {
    const { cookie } = await signIn(`buyer${++seq}@example.com`);
    const h = { cookie };
    const rid = (await call("POST", "/v1/recipients", h, { name: "Maryam Rezaei", countryCode: country, phone: ({ IR: "09123456789", SE: "+46701234567" } as Record<string, string>)[country] ?? "+12025550123" })).json().id as string;
    const addr = country === "US" ? { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } : { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" };
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: country, fields: addr, ...(country === "IR" ? { lat: 35.7, lng: 51.4, pinAccuracyM: 15 } : {}) });
    expect(a.statusCode).toBe(200);
    const added = await call("POST", "/v1/cart/deliveries", h, {
      recipientId: rid, addressId: a.json().id, deliveryDate: futureDate(), ...(country === "US" ? { windowId: usWindow } : {}), giftMessage: "Happy birthday",
    });
    return { h, rid, addedRes: added, cartDeliveryId: (added.json().deliveries?.[0]?.id ?? "") as string, lines, country };
  }
  async function fill(h: Record<string, string>, cartDeliveryId: string, lines: { variantId: string; qty: number }[]) {
    for (const l of lines) {
      const r = await call("POST", `/v1/cart/deliveries/${cartDeliveryId}/items`, h, l);
      expect(r.statusCode).toBe(200);
    }
  }
  async function placeOrder(lines: { variantId: string; qty: number }[]) {
    const b = await buyerWithCart(lines);
    expect(b.addedRes.statusCode).toBe(200);
    await fill(b.h, b.cartDeliveryId, lines);
    const q = await call("POST", "/v1/checkout/quote", b.h, {});
    expect(q.statusCode).toBe(200);
    const quote = q.json() as Json;
    const key = `idem-key-${++seq}-${Date.now()}`;
    const o = await call("POST", "/v1/orders", b.h, { quoteId: quote.quoteId, idempotencyKey: key });
    expect(o.statusCode).toBe(200);
    return { ...b, quote, key, order: o.json().order as Json, payment: o.json().payment as Json };
  }
  async function paidOrder(lines: { variantId: string; qty: number }[]) {
    const p = await placeOrder(lines);
    const cap = await call("POST", `/v1/orders/${p.order.id}/capture`, p.h, {});
    expect(cap.statusCode).toBe(200);
    expect(cap.json().order.state).toBe("paid");
    const order = (await call("GET", `/v1/orders/${p.order.id}`, p.h)).json() as Json;
    return { ...p, order, deliveryId: order.deliveries[0].id as string };
  }

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      // A fresh database per run, so the suite can be re-run against the same server.
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database alerts_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/alerts_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    fake = new FakeRail({ webhookSecret: "fake-secret" });
    rails = new Rails([fake], "fake");
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false, rails });
    opsAdmin = await tokenHeaders(["areas:read", "areas:write", "countries:read", "countries:write"]);
    usArea = await mkArea("US", `us-all-${RUN}`);
    await mkArea("IR", `ir-all-${RUN}`);
    const w = await call("PUT", `/v1/admin/service-areas/${usArea}/delivery-windows`, opsAdmin, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    expect(w.statusCode).toBe(200);
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, usArea)))[0]!.id;
    cheap = await addProduct(`roses-${RUN}`, 2500, "US");
    pricey = await addProduct(`orchid-${RUN}`, 7000, "US");

    adminH = await tokenHeaders(["alerts:read", "alerts:write", "alerts:admin"]);
    readOnlyH = await tokenHeaders(["alerts:read"]);
    opsWriteH = await tokenHeaders(["alerts:read", "alerts:write"]);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`drop database if exists alerts_${RUN} with (force)`);
      await admin.end();
    }
  });

  const idem = () => `alerts-key-${++seq}-${Date.now()}`;
  const HOUR = 3600_000;
  const ago = (ms: number) => new Date(Date.now() - ms);
  const mine = (a: Json[], key: string) => a.find((x) => x.dedupKey === key);
  const evaluate = (now?: Date, force = true) => evaluateAlerts(db, { force, ...(now ? { now } : {}) });
  async function list(h: Record<string, string>, qs = "") {
    const r = await call("GET", `/v1/ops/alerts?limit=200${qs}`, h);
    expect(r.statusCode).toBe(200);
    return r.json().alerts as Json[];
  }
  /** A payment on a paid order, plus helpers to hang refunds off it. */
  async function paymentOf(orderId: string) {
    const r = await db.execute(sql`select id, rail from payments where order_id = ${orderId} limit 1`);
    return r.rows[0] as { id: string; rail: string };
  }
  async function addRefund(orderId: string, state: "pending" | "failed" | "succeeded", opts: { amount?: number; ageMs?: number; careIssueId?: string } = {}) {
    const p = await paymentOf(orderId);
    const at = ago(opts.ageMs ?? 2 * HOUR);
    const r = await db.execute(sql`insert into refunds (payment_id, order_id, rail, state, amount_minor, currency, reason, idempotency_key, care_issue_id, created_at, updated_at)
      values (${p.id}, ${orderId}, ${p.rail}, ${state}, ${opts.amount ?? 100}, 'EUR', 'test', ${idem()}, ${opts.careIssueId ?? null}, ${at.toISOString()}, ${at.toISOString()}) returning id`);
    return (r.rows[0] as { id: string }).id;
  }
  async function addIssue(orderId: string, status: "open" | "resolved", ageMs: number) {
    const [o] = (await db.execute(sql`select user_id from orders where id = ${orderId}`)).rows as { user_id: string }[];
    const at = ago(ageMs).toISOString();
    const r = await db.execute(sql`insert into care_issues (ref, user_id, order_id, category, status, subject, created_at, updated_at)
      values (${`CI-${RUN}${++seq}`}, ${o!.user_id}, ${orderId}, 'damaged', ${status}, 'Wilted', ${at}, ${at}) returning id`);
    return (r.rows[0] as { id: string }).id;
  }

  it("flags a delivery stuck past its window, dedups, and resolves itself when it is delivered", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const key = `order_stuck:${p.deliveryId}`;
    await evaluate();
    expect(mine(await list(adminH), key)).toBeUndefined(); // delivery date is in the future
    const late = new Date(Date.now() + 12 * 86400000);
    const first = await evaluate(late);
    expect(first.created).toBeGreaterThanOrEqual(1);
    const a1 = mine(await list(adminH), key)!;
    expect(a1.rule).toBe("order_stuck");
    expect(a1.status).toBe("open");
    const again = await evaluate(new Date(late.getTime() + 60_000));
    expect(again.created).toBe(0);
    const open = (await list(adminH)).filter((x) => x.dedupKey === key);
    expect(open).toHaveLength(1);
    expect(open[0].id).toBe(a1.id);
    expect(open[0].occurrences).toBe(2);
    await db.execute(sql`update deliveries set state = 'delivered' where id = ${p.deliveryId}`);
    const res = await evaluate(new Date(late.getTime() + 120_000));
    expect(res.autoResolved).toBeGreaterThanOrEqual(1);
    const done = (await list(adminH, "&status=resolved")).find((x) => x.id === a1.id)!;
    expect(done.resolution).toBe("auto");
  });

  it("flags stuck refunds (pending and failed) and clears them once the refund settles", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const pending = await addRefund(p.order.id, "pending", { ageMs: 45 * 60_000 });
    const failed = await addRefund(p.order.id, "failed", { amount: 200 });
    const fresh = await addRefund(p.order.id, "pending", { amount: 300, ageMs: 60_000 });
    await evaluate();
    const all = await list(adminH);
    expect(mine(all, `refund_stuck:${pending}`)?.severity).not.toBe("critical");
    expect(mine(all, `refund_stuck:${failed}`)?.severity).toBe("critical");
    expect(mine(all, `refund_stuck:${fresh}`)).toBeUndefined();
    await db.execute(sql`update refunds set state = 'succeeded', updated_at = now() where id = ${pending}`);
    await evaluate();
    expect(mine(await list(adminH), `refund_stuck:${pending}`)).toBeUndefined();
  });

  it("flags a care credit that failed after the issue was resolved, until a retry succeeds", async () => {
    const p = await paidOrder([{ variantId: pricey, qty: 1 }]);
    const issue = await addIssue(p.order.id, "resolved", 5 * HOUR);
    const failed = await addRefund(p.order.id, "failed", { amount: 500, careIssueId: issue });
    await evaluate();
    const all = await list(adminH);
    const a = mine(all, `care_refund_failed:${failed}`)!;
    expect(a.severity).toBe("critical");
    expect(mine(all, `refund_stuck:${failed}`)).toBeUndefined(); // not double-reported
    await addRefund(p.order.id, "succeeded", { amount: 500, careIssueId: issue, ageMs: 60_000 });
    await evaluate();
    expect(mine(await list(adminH), `care_refund_failed:${failed}`)).toBeUndefined();
  });

  async function markOrphan(paymentId: string, orderId: string) {
    await db.execute(sql`insert into audit_log (action, entity_type, entity_id, after) values ('payment.orphan_capture', 'payment', ${paymentId}, ${JSON.stringify({ orderId })}::jsonb)`);
    await db.execute(sql`update payments set captured_at = ${ago(HOUR).toISOString()} where id = ${paymentId}`);
  }
  const orphanRefund = async (orderId: string, paymentId: string, state: "pending" | "failed" | "succeeded", amount: number) =>
    db.execute(sql`insert into refunds (payment_id, order_id, rail, state, amount_minor, currency, reason, idempotency_key)
      values (${paymentId}, ${orderId}, ${(await paymentOf(orderId)).rail}, ${state}, ${amount}, 'EUR', 'orphan', ${`${paymentId}:orphan:${paymentId}`})`);

  it("flags an orphan capture (the system's own marker) until its orphan refund succeeds, whatever the order state", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const pay = await paymentOf(p.order.id);
    await markOrphan(pay.id, p.order.id); // the order is still 'paid': the state does not matter
    await evaluate();
    const a = mine(await list(adminH), `payment_orphan:${pay.id}`)!;
    expect(a.rule).toBe("payment_orphan");
    expect(a.severity).toBe("critical");
    const amount = Number((await db.execute(sql`select amount_minor::text as a from payments where id = ${pay.id}`)).rows[0]!.a);
    await orphanRefund(p.order.id, pay.id, "pending", amount);
    await evaluate();
    expect(mine(await list(adminH), `payment_orphan:${pay.id}`)).toBeDefined(); // a pending orphan refund is not enough
    await db.execute(sql`update refunds set state = 'succeeded' where payment_id = ${pay.id}`);
    await evaluate();
    expect(mine(await list(adminH), `payment_orphan:${pay.id}`)).toBeUndefined();
  });

  it("does not call an unmarked capture on a cancelled order an orphan, and flags underpaid captures separately as a warning", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const pay = await paymentOf(p.order.id);
    await db.execute(sql`update payments set captured_at = ${ago(HOUR).toISOString()} where id = ${pay.id}`);
    await db.execute(sql`update orders set state = 'cancelled' where id = ${p.order.id}`);
    await evaluate();
    expect(mine(await list(adminH), `payment_orphan:${pay.id}`)).toBeUndefined();

    const u = await placeOrder([{ variantId: cheap, qty: 1 }]);
    const upay = await db.execute(sql`insert into payments (intent_id, order_id, rail, provider_payment_id, amount_minor, currency, captured_at)
      select i.id, i.order_id, i.rail, ${`under-${RUN}-${seq}`}, 100, i.currency, ${ago(HOUR).toISOString()} from payment_intents i where i.order_id = ${u.order.id} limit 1 returning id, intent_id`);
    const row = upay.rows[0] as { id: string; intent_id: string };
    await db.execute(sql`update payment_intents set state = 'underpaid' where id = ${row.intent_id}`);
    await evaluate();
    const all = await list(adminH);
    const a = mine(all, `payment_underpaid:${row.id}`)!;
    expect(a.severity).toBe("warn");
    expect(mine(all, `payment_orphan:${row.id}`)).toBeUndefined();
    await db.execute(sql`update orders set state = 'cancelled' where id = ${u.order.id}`);
    await evaluate();
    expect(mine(await list(adminH), `payment_underpaid:${row.id}`)).toBeUndefined();
  });

  it("flags a stuck delivery on a partially refunded order", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    await db.execute(sql`update orders set state = 'partially_refunded' where id = ${p.order.id}`);
    await evaluate(new Date(Date.now() + 12 * 86400000));
    expect(mine(await list(adminH), `order_stuck:${p.deliveryId}`)).toBeDefined();
  });

  it("flags care issues open too long", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const old = await addIssue(p.order.id, "open", 30 * HOUR);
    const recent = await addIssue(p.order.id, "open", HOUR);
    await evaluate();
    const all = await list(adminH);
    expect(mine(all, `care_open_too_long:${old}`)?.severity).toBe("warn");
    expect(mine(all, `care_open_too_long:${recent}`)).toBeUndefined();
    await db.execute(sql`update care_issues set status = 'resolved' where id = ${old}`);
    await evaluate();
    expect(mine(await list(adminH), `care_open_too_long:${old}`)).toBeUndefined();
  });

  it("flags a non-zero trial balance per currency", async () => {
    await paidOrder([{ variantId: cheap, qty: 1 }]);
    await evaluate();
    expect(mine(await list(adminH), "trial_balance:USD")).toBeUndefined();
    // Bypass the ledger triggers to fabricate an unbalanced entry, then remove it again.
    const ids: { entry?: string } = {};
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      const acct = (await tx.execute(sql`select id from ledger_accounts limit 1`)).rows[0] as { id: string };
      const e = await tx.execute(sql`insert into journal_entries (posting_key, source_type, source_id) values (${`alerts-test:${RUN}`}, 'test', ${RUN}) returning id`);
      ids.entry = (e.rows[0] as { id: string }).id;
      await tx.execute(sql`insert into journal_lines (entry_id, account_id, debit_minor, credit_minor, currency) values (${ids.entry}, ${acct.id}, 5, 0, 'USD')`);
    });
    try {
      await evaluate();
      const a = mine(await list(adminH), "trial_balance:USD")!;
      expect(a.severity).toBe("critical");
      expect(a.detail.differenceMinor).toBe("5");
    } finally {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.execute(sql`delete from journal_lines where entry_id = ${ids.entry}`);
        await tx.execute(sql`delete from journal_entries where id = ${ids.entry}`);
      });
    }
    await evaluate();
    expect(mine(await list(adminH), "trial_balance:USD")).toBeUndefined();
  });

  it("acks, snoozes and resolves with audit rows; resolved alerts reject further changes", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const issue = await addIssue(p.order.id, "open", 40 * HOUR);
    await evaluate();
    const a = mine(await list(adminH), `care_open_too_long:${issue}`)!;
    const post = (path: string, payload: object, h = adminH) => call("POST", `/v1/ops/alerts/${a.id}/${path}`, h, { idempotencyKey: idem(), ...payload });

    expect((await post("ack", {}, readOnlyH)).statusCode).toBe(403);
    const ack = await post("ack", {});
    expect(ack.statusCode).toBe(200);
    expect(ack.json().status).toBe("acknowledged");
    await evaluate();
    expect(mine(await list(adminH), a.dedupKey).status).toBe("acknowledged"); // still one alert, still acknowledged

    const sn = await post("snooze", { minutes: 60 });
    expect(sn.json().status).toBe("snoozed");
    expect(sn.json().snoozedUntil).toBeTruthy();
    await evaluate();
    expect(mine(await list(adminH), a.dedupKey).status).toBe("snoozed");
    const wake = await evaluate(new Date(Date.now() + 2 * HOUR));
    expect(wake.reopened).toBeGreaterThanOrEqual(1);
    expect(mine(await list(adminH), a.dedupKey).status).toBe("acknowledged"); // the snooze kept the ack

    const key = idem();
    const res = await call("POST", `/v1/ops/alerts/${a.id}/resolve`, adminH, { idempotencyKey: key, note: "handled by phone" });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("resolved");
    expect(res.json().resolution).toBe("manual");
    expect((await post("ack", {})).statusCode).toBe(409);
    expect((await post("snooze", { minutes: 10 })).statusCode).toBe(409);
    const actions = (await db.select().from(auditLog).where(eq(auditLog.entityId, a.id))).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["alert.ack", "alert.snooze", "alert.resolve"]));
    // The condition persists, so the next evaluation raises a fresh alert.
    await evaluate();
    const fresh = mine(await list(adminH), a.dedupKey)!;
    expect(fresh.id).not.toBe(a.id);
    expect(fresh.status).toBe("open");
  });

  it("evaluates on demand and keeps thresholds configurable by admin only", async () => {
    const run = await call("POST", "/v1/ops/alerts/evaluate", adminH, { idempotencyKey: idem() });
    expect(run.statusCode).toBe(200);
    expect(typeof run.json().created).toBe("number");
    expect((await call("POST", "/v1/ops/alerts/evaluate", readOnlyH, { idempotencyKey: idem() })).statusCode).toBe(403);

    const before = (await call("GET", "/v1/admin/alerts/thresholds", adminH)).json();
    expect(before.thresholds.careOpenHours).toBe(24);
    expect((await call("POST", "/v1/admin/alerts/thresholds", opsWriteH, { idempotencyKey: idem(), careOpenHours: 1 })).statusCode).toBe(403);
    try {
      const set = await call("POST", "/v1/admin/alerts/thresholds", adminH, { idempotencyKey: idem(), careOpenHours: 2 });
      expect(set.statusCode).toBe(200);
      expect(set.json().thresholds.careOpenHours).toBe(2);
      expect(set.json().thresholds.orderStuckMinutes).toBe(60); // partial update keeps the rest
      expect((await call("POST", "/v1/admin/alerts/thresholds", adminH, { idempotencyKey: idem(), careOpenHours: 0 })).statusCode).toBe(400);
      // A tighter threshold now catches a 3h-old issue.
      const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
      const issue = await addIssue(p.order.id, "open", 3 * HOUR);
      await evaluate();
      expect(mine(await list(adminH), `care_open_too_long:${issue}`)).toBeDefined();
    } finally {
      await call("POST", "/v1/admin/alerts/thresholds", adminH, { idempotencyKey: idem(), careOpenHours: 24 });
    }
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "alert_thresholds.set"));
    expect(audits.length).toBeGreaterThanOrEqual(2);
  });

  it("caps thresholds at sane maxima", async () => {
    for (const bad of [{ trialBalanceToleranceMinor: 101 }, { orderStuckMinutes: 1441 }, { refundStuckMinutes: 1441 }, { orphanPaymentMinutes: 1441 }, { careOpenHours: 169 }]) {
      expect((await call("POST", "/v1/admin/alerts/thresholds", adminH, { idempotencyKey: idem(), ...bad })).statusCode).toBe(400);
    }
  });

  async function humanHeaders(role: "ops" | "admin") {
    const email = `human${++seq}@example.com`;
    const { cookie } = await signIn(email);
    const [u] = await db.update(users).set({ kind: "staff", twoFactorEnabled: true }).where(sql`lower(${users.email}) = ${email}`).returning();
    await db.insert(staffRoles).values({ userId: u!.id, role });
    return { cookie };
  }
  const auditCount = async (id: string, action: string) => (await db.select().from(auditLog).where(eq(auditLog.entityId, id))).filter((r) => r.action === action).length;

  it("replaying an Idempotency-Key returns the result without a second audit row, and a snooze keeps the ack", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const issue = await addIssue(p.order.id, "open", 40 * HOUR);
    await evaluate();
    const a = mine(await list(adminH), `care_open_too_long:${issue}`)!;
    const url = (x: string) => `/v1/ops/alerts/${a.id}/${x}`;
    const ackKey = idem();
    expect((await call("POST", url("ack"), adminH, { idempotencyKey: ackKey })).statusCode).toBe(200);
    expect((await call("POST", url("ack"), adminH, { idempotencyKey: ackKey })).json().status).toBe("acknowledged");
    expect(await auditCount(a.id, "alert.ack")).toBe(1);
    const snKey = idem();
    const sn1 = await call("POST", url("snooze"), adminH, { idempotencyKey: snKey, minutes: 30 });
    const sn2 = await call("POST", url("snooze"), adminH, { idempotencyKey: snKey, minutes: 30 });
    expect(sn1.statusCode).toBe(200);
    expect(sn2.json().snoozedUntil).toBe(sn1.json().snoozedUntil);
    expect(await auditCount(a.id, "alert.snooze")).toBe(1);
    expect(sn1.json().ackedAt).toBeTruthy(); // the ack survives the snooze
    const rKey = idem();
    await call("POST", url("resolve"), adminH, { idempotencyKey: rKey });
    expect((await call("POST", url("resolve"), adminH, { idempotencyKey: rKey })).json().status).toBe("resolved");
    expect(await auditCount(a.id, "alert.resolve")).toBe(1);
  });

  it("only a human may snooze a critical alert; a token may snooze a warning", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const failed = await addRefund(p.order.id, "failed", { amount: 150 });
    const issue = await addIssue(p.order.id, "open", 40 * HOUR);
    await evaluate();
    const all = await list(adminH);
    const crit = mine(all, `refund_stuck:${failed}`)!;
    expect(crit.severity).toBe("critical");
    const warn = mine(all, `care_open_too_long:${issue}`)!;
    const denied = await call("POST", `/v1/ops/alerts/${crit.id}/snooze`, adminH, { idempotencyKey: idem(), minutes: 60 });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code ?? denied.json().error).toBeDefined();
    expect((await call("POST", `/v1/ops/alerts/${warn.id}/snooze`, adminH, { idempotencyKey: idem(), minutes: 60 })).statusCode).toBe(200);
    const human = await humanHeaders("ops");
    const ok = await call("POST", `/v1/ops/alerts/${crit.id}/snooze`, human, { idempotencyKey: idem(), minutes: 60 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().status).toBe("snoozed");
  });

  it("a token cannot wont_fix a critical alert, and a dismissal does not survive a severity rise", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const failed = await addRefund(p.order.id, "failed", { amount: 150 });
    const pending = await addRefund(p.order.id, "pending", { ageMs: 45 * 60_000, amount: 111 });
    await evaluate();
    const all = await list(adminH);
    const crit = mine(all, `refund_stuck:${failed}`)!;
    expect(crit.severity).toBe("critical");
    const denied = await call("POST", `/v1/ops/alerts/${crit.id}/resolve`, adminH, { idempotencyKey: idem(), resolution: "wont_fix" });
    expect(denied.statusCode).toBe(403);
    expect((await call("POST", `/v1/ops/alerts/${crit.id}/resolve`, adminH, { idempotencyKey: idem(), resolution: "fixed" })).statusCode).toBe(200);
    const warn = mine(all, `refund_stuck:${pending}`)!;
    expect(warn.severity).toBe("warn");
    expect((await call("POST", `/v1/ops/alerts/${warn.id}/resolve`, adminH, { idempotencyKey: idem(), resolution: "wont_fix" })).statusCode).toBe(200);
    await evaluate();
    expect(mine(await list(adminH), warn.dedupKey)).toBeUndefined();
    await evaluate(new Date(Date.now() + 2 * HOUR));
    const b = mine(await list(adminH), warn.dedupKey)!;
    expect(b.severity).toBe("critical");
    expect(b.status).toBe("open");
  });

  it("a rising severity reopens an acknowledged alert", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const pending = await addRefund(p.order.id, "pending", { ageMs: 45 * 60_000, amount: 111 });
    await evaluate();
    const a = mine(await list(adminH), `refund_stuck:${pending}`)!;
    expect(a.severity).toBe("warn");
    expect((await call("POST", `/v1/ops/alerts/${a.id}/ack`, adminH, { idempotencyKey: idem() })).statusCode).toBe(200);
    await evaluate(new Date(Date.now() + 2 * HOUR)); // now 165 minutes old: >= 3x the threshold
    const b = mine(await list(adminH), `refund_stuck:${pending}`)!;
    expect(b.severity).toBe("critical");
    expect(b.status).toBe("open");
    expect(b.ackedAt).toBeNull();
  });

  it("wont_fix dismisses an alert until the entity changes", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const issue = await addIssue(p.order.id, "open", 40 * HOUR);
    await evaluate();
    const a = mine(await list(adminH), `care_open_too_long:${issue}`)!;
    const r = await call("POST", `/v1/ops/alerts/${a.id}/resolve`, adminH, { idempotencyKey: idem(), resolution: "wont_fix", note: "known" });
    expect(r.json().resolution).toBe("wont_fix");
    await evaluate();
    await evaluate();
    expect(mine(await list(adminH), a.dedupKey)).toBeUndefined(); // suppressed
    await db.execute(sql`update care_issues set status = 'in_progress' where id = ${issue}`); // entity changed
    await evaluate();
    const again = mine(await list(adminH), a.dedupKey)!;
    expect(again.id).not.toBe(a.id);
    expect(again.status).toBe("open");
    // a plain fix is not a dismissal: it comes straight back
    await call("POST", `/v1/ops/alerts/${again.id}/resolve`, adminH, { idempotencyKey: idem() });
    await evaluate();
    expect(mine(await list(adminH), a.dedupKey)).toBeDefined();
  });

  it("a failing rule is reported and does not roll back the others or auto-resolve its own alerts", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const issue = await addIssue(p.order.id, "open", 40 * HOUR);
    const failed = await addRefund(p.order.id, "failed", { amount: 123 });
    await evaluate();
    expect(mine(await list(adminH), `care_open_too_long:${issue}`)).toBeDefined();
    await db.execute(sql`alter table care_issues rename column category to category_x`);
    try {
      const res = await evaluate();
      expect(res.failedRules.map((f) => f.rule)).toContain("care_open_too_long");
      const body = (await call("GET", "/v1/ops/alerts?limit=200", adminH)).json();
      expect(body.engine.failedRules.map((f: Json) => f.rule)).toContain("care_open_too_long");
      expect(body.engine.lastRunAt).toBeTruthy();
      expect(mine(body.alerts, `care_open_too_long:${issue}`)).toBeDefined(); // untouched, not auto-resolved
      expect(mine(body.alerts, `refund_stuck:${failed}`)).toBeDefined(); // the other rules still committed
    } finally {
      await db.execute(sql`alter table care_issues rename column category_x to category`);
    }
    const ok = await evaluate();
    expect(ok.failedRules).toEqual([]);
    expect((await call("GET", "/v1/ops/alerts?limit=1", adminH)).json().engine.failedRules).toEqual([]);
  });

  it("two concurrent evaluations create no duplicates", async () => {
    const p = await paidOrder([{ variantId: cheap, qty: 1 }]);
    const issue = await addIssue(p.order.id, "open", 50 * HOUR);
    const [r1, r2] = await Promise.all([evaluate(), evaluate()]);
    expect(r1.created + r2.created).toBeGreaterThanOrEqual(1);
    const rows = await db.execute(sql`select count(*)::int as n from alerts where dedup_key = ${`care_open_too_long:${issue}`}`);
    expect((rows.rows[0] as { n: number }).n).toBe(1);
    const dups = await db.execute(sql`select dedup_key from alerts where status <> 'resolved' group by dedup_key having count(*) > 1`);
    expect(dups.rows).toHaveLength(0);
  });

  it("runs the trial balance at most hourly unless forced", async () => {
    const t0 = new Date(Date.now() + 30 * 86400000);
    await evaluate(t0, true);
    const soon = await evaluate(new Date(t0.getTime() + 10 * 60_000), false);
    expect(soon.skippedRules).toContain("trial_balance");
    const later = await evaluate(new Date(t0.getTime() + 61 * 60_000), false);
    expect(later.skippedRules).not.toContain("trial_balance");
    expect((await evaluate(new Date(t0.getTime() + 62 * 60_000), true)).skippedRules).toEqual([]);
  });

  it("filters by status and rule", async () => {
    const onlyOpen = await list(adminH, "&status=open");
    expect(onlyOpen.every((x) => x.status === "open")).toBe(true);
    const rule = await list(adminH, "&rule=trial_balance");
    expect(rule.every((x) => x.rule === "trial_balance")).toBe(true);
  });
});
