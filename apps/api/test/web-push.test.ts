import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb, notificationsOutbox, pushSubscriptions, runMigrations } from "@snapremote/db";
import { sampleData } from "@snapremote/emails";
import { count, eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { MailSender, OutboundMail } from "../src/auth/email.js";
import { drainOutbox } from "../src/notifications/drain.js";
import { enqueueNotification } from "../src/notifications/enqueue.js";
import { vapidPublicKey, webPushSenderFromEnv, type PushPayload, type PushSender, type PushTarget } from "../src/notifications/push.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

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
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

const BASE = "http://localhost:3000";
class FakeMail implements MailSender {
  sent: OutboundMail[] = [];
  async sendMail(m: OutboundMail) {
    this.sent.push(m);
  }
}
class FakePush implements PushSender {
  publicKey = "pk";
  calls: { target: PushTarget; payload: PushPayload }[] = [];
  /** endpoint -> status code to fail with */
  failWith = new Map<string, number>();
  async send(target: PushTarget, payload: PushPayload) {
    const code = this.failWith.get(target.endpoint);
    if (code) throw Object.assign(new Error(`push ${code}`), { statusCode: code });
    this.calls.push({ target, payload });
  }
}

describe("web push env", () => {
  it("is disabled cleanly when VAPID is unset or partial", () => {
    expect(vapidPublicKey({})).toBeNull();
    expect(vapidPublicKey({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" })).toBeNull();
    expect(webPushSenderFromEnv({})).toBeNull();
    expect(vapidPublicKey({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "mailto:x@example.com" })).toBe("a");
  });
});

describe.skipIf(!available)("web push and preferences", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let seq = 0;
  const RUN = Date.now().toString(36);
  const sub = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${RUN}-${n}`, keys: { p256dh: "p256dh-key", auth: "auth-key" } });

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const call = (method: "GET" | "POST" | "PUT", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  async function buyer() {
    const email = `push-${++seq}-${RUN}@example.com`;
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    return { email, h: { cookie: cookiesOf(ok) } };
  }
  const enqueue = (to: string, key: string, type: "order_confirmed" | "delivered" = "order_confirmed") =>
    db.transaction((tx) => enqueueNotification(tx, { type, to, locale: "en", data: sampleData(type, "en"), dedupeKey: key }));

  beforeAll(async () => {
    process.env.VAPID_PUBLIC_KEY = "test-public-key";
    process.env.VAPID_PRIVATE_KEY = "test-private-key";
    process.env.VAPID_SUBJECT = "mailto:test@example.com";
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database push_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/push_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false });
  }, 180_000);
  afterAll(async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
    await app?.close();
    await close?.();
  });

  it("requires a signed-in buyer and exposes the public key", async () => {
    expect((await call("GET", "/v1/notifications/preferences", {})).statusCode).toBe(401);
    expect((await call("POST", "/v1/notifications/push/subscriptions", {}, sub(0))).statusCode).toBe(401);
    const cfg = await call("GET", "/v1/notifications/push/config", {});
    expect(cfg.json()).toEqual({ enabled: true, publicKey: "test-public-key" });
  });

  it("subscribe is idempotent per endpoint; unsubscribe removes it", async () => {
    const { h } = await buyer();
    const a = await call("POST", "/v1/notifications/push/subscriptions", { ...h, "idempotency-key": "key-12345678" }, sub(1));
    expect(a.statusCode).toBe(200);
    const b = await call("POST", "/v1/notifications/push/subscriptions", { ...h, "idempotency-key": "key-12345678" }, sub(1));
    expect(b.json().id).toBe(a.json().id);
    expect(b.json().subscriptions).toBe(1);
    expect((await call("POST", "/v1/notifications/push/subscriptions", h, { endpoint: "nope", keys: sub(1).keys })).statusCode).toBe(400);
    const un = await call("POST", "/v1/notifications/push/unsubscribe", h, { endpoint: sub(1).endpoint });
    expect(un.json()).toEqual({ removed: true, subscriptions: 0 });
    expect((await call("POST", "/v1/notifications/push/unsubscribe", h, { endpoint: sub(1).endpoint })).json().removed).toBe(false);
  });

  it("rejects non-push endpoints (SSRF) and never reassigns another user's endpoint", async () => {
    const a = await buyer();
    const b = await buyer();
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://evil.example.com/x", "https://fcm.googleapis.com.evil.com/x", "https://localhost:8080/x"]) {
      expect((await call("POST", "/v1/notifications/push/subscriptions", a.h, { endpoint, keys: sub(9).keys })).statusCode).toBe(400);
    }
    const ep = { endpoint: "https://updates.push.services.mozilla.com/wpush/v2/" + RUN, keys: sub(1).keys };
    expect((await call("POST", "/v1/notifications/push/subscriptions", a.h, ep)).statusCode).toBe(200);
    // another user cannot take it over; the owner can still refresh keys
    expect((await call("POST", "/v1/notifications/push/subscriptions", b.h, ep)).statusCode).toBe(409);
    expect((await call("POST", "/v1/notifications/push/subscriptions", a.h, { ...ep, keys: { p256dh: "new", auth: "new" } })).statusCode).toBe(200);
    expect((await call("POST", "/v1/notifications/push/unsubscribe", b.h, { endpoint: ep.endpoint })).json().removed).toBe(false);
  });

  it("preferences default to all on and update per channel x event", async () => {
    const { h } = await buyer();
    const g = (await call("GET", "/v1/notifications/preferences", h)).json();
    expect(g.preferences.every((p: { enabled: boolean }) => p.enabled)).toBe(true);
    expect(g.preferences).toHaveLength(16);
    const u = await call("PUT", "/v1/notifications/preferences", h, { preferences: [{ channel: "push", event: "delivered", enabled: false }] });
    expect(u.statusCode).toBe(200);
    const off = (u.json().preferences as { channel: string; event: string; enabled: boolean }[]).filter((p) => !p.enabled);
    expect(off).toEqual([{ channel: "push", event: "delivered", enabled: false }]);
    expect((await call("PUT", "/v1/notifications/preferences", h, { preferences: [{ channel: "sms", event: "delivered", enabled: false }] })).statusCode).toBe(400);
  });

  it("sends push with email by default, respects opt-outs, drops expired subscriptions", async () => {
    const { email, h } = await buyer();
    await call("POST", "/v1/notifications/push/subscriptions", h, sub(10));
    await call("POST", "/v1/notifications/push/subscriptions", h, sub(11));
    const mail = new FakeMail();
    const push = new FakePush();

    // default: email + push to both devices
    await enqueue(email, `d1-${RUN}`);
    await drainOutbox(db, mail, { push });
    expect(mail.sent).toHaveLength(1);
    expect(push.calls).toHaveLength(2);
    expect(push.calls[0]!.payload.title).toBeTruthy();

    // push off for this event: email still goes, no push
    await call("PUT", "/v1/notifications/preferences", h, { preferences: [{ channel: "push", event: "order_confirmed", enabled: false }] });
    await enqueue(email, `d2-${RUN}`);
    await drainOutbox(db, mail, { push });
    expect(mail.sent).toHaveLength(2);
    expect(push.calls).toHaveLength(2);

    // essential emails (receipts, payment problems, refunds, address link) cannot be switched off
    for (const event of ["order_confirmed", "payment_failed", "refund_issued", "recipient_confirm_address"])
      expect((await call("PUT", "/v1/notifications/preferences", h, { preferences: [{ channel: "email", event, enabled: false }] })).statusCode).toBe(400);

    // email off, push on (non-essential event): push only; the row is closed as suppressed
    await call("PUT", "/v1/notifications/preferences", h, { preferences: [{ channel: "push", event: "order_confirmed", enabled: true }, { channel: "email", event: "delivered", enabled: false }] });
    const id = (await enqueue(email, `d3-${RUN}`, "delivered"))!;
    const r = await drainOutbox(db, mail, { push });
    expect(r.sent).toBe(1);
    expect(mail.sent).toHaveLength(2);
    expect(push.calls).toHaveLength(4);
    const [row] = await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.id, id));
    expect(row!.status).toBe("sent");
    expect(row!.lastError).toContain("suppressed");

    // a 410 deletes that subscription; a 500 keeps it and does not fail the row
    push.failWith.set(sub(10).endpoint, 410);
    push.failWith.set(sub(11).endpoint, 500);
    await enqueue(email, `d4-${RUN}`);
    expect(await drainOutbox(db, mail, { push })).toEqual({ sent: 1, retried: 0, failed: 0 });
    const left = await db.select({ e: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, (await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sub(11).endpoint)))[0]!.userId));
    expect(left.map((x) => x.e)).toEqual([sub(11).endpoint]);
  });

  it("without a push sender only email is sent; non-users get email", async () => {
    const { email, h } = await buyer();
    await call("POST", "/v1/notifications/push/subscriptions", h, sub(20));
    const mail = new FakeMail();
    await enqueue(email, `n1-${RUN}`);
    await enqueue(`stranger-${RUN}@example.com`, `n2-${RUN}`);
    expect(await drainOutbox(db, mail)).toEqual({ sent: 2, retried: 0, failed: 0 });
    expect(mail.sent).toHaveLength(2);
    expect((await db.select({ n: count() }).from(pushSubscriptions))[0]!.n).toBeGreaterThan(0);
  });

  it("subscribing is refused with 409 when push is disabled", async () => {
    const { h } = await buyer();
    const saved = process.env.VAPID_SUBJECT;
    delete process.env.VAPID_SUBJECT;
    const r = await call("POST", "/v1/notifications/push/subscriptions", h, sub(30));
    process.env.VAPID_SUBJECT = saved;
    expect(r.statusCode).toBe(409);
  });
});
