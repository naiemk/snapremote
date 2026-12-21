import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, notificationsOutbox, runMigrations } from "@snapremote/db";
import { sampleData } from "@snapremote/emails";
import { count, eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import type { MailSender, OutboundMail } from "../src/auth/email.js";
import { drainOutbox } from "../src/notifications/drain.js";
import { enqueueNotification } from "../src/notifications/enqueue.js";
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

class FakeSender implements MailSender {
  sent: OutboundMail[] = [];
  failTimes = 0;
  constructor(private readonly delayMs = 0) {}
  async sendMail(mail: OutboundMail): Promise<void> {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.failTimes > 0) {
      this.failTimes--;
      throw new Error("smtp down");
    }
    this.sent.push(mail);
  }
}

describe.skipIf(!available)("notifications outbox", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: true, rateLimit: false });
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });
  beforeEach(async () => {
    await db.delete(notificationsOutbox);
  });

  const enqueue = (to: string, extra: { dedupeKey?: string } = {}) =>
    db.transaction((tx) => enqueueNotification(tx, { type: "order_confirmed", to, locale: "en", data: sampleData("order_confirmed", "en"), ...extra }));

  it("enqueue in a rolled-back transaction sends nothing", async () => {
    await expect(
      db.transaction(async (tx) => {
        await enqueueNotification(tx, { type: "delivered", to: "a@example.com", locale: "sv", data: sampleData("delivered", "sv") });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    const sender = new FakeSender();
    expect((await db.select({ n: count() }).from(notificationsOutbox))[0]!.n).toBe(0);
    expect(await drainOutbox(db, sender)).toEqual({ sent: 0, retried: 0, failed: 0 });
    expect(sender.sent).toHaveLength(0);
  });

  it("rejects data that does not match the template, and dedupes by key", async () => {
    await expect(
      db.transaction((tx) => enqueueNotification(tx, { type: "refund_issued", to: "a@example.com", locale: "en", data: { name: "x" } as never })),
    ).rejects.toThrow();
    expect(await enqueue("d@example.com", { dedupeKey: "k1" })).toBeTruthy();
    expect(await enqueue("d@example.com", { dedupeKey: "k1" })).toBeNull();
  });

  it("two concurrent drainers send each row exactly once", async () => {
    for (let i = 0; i < 8; i++) await enqueue(`u${i}@example.com`);
    const sender = new FakeSender(20);
    const [a, b] = await Promise.all([drainOutbox(db, sender), drainOutbox(db, sender)]);
    expect(a.sent + b.sent).toBe(8);
    expect(a.sent).toBeGreaterThan(0);
    expect(b.sent).toBeGreaterThan(0);
    expect(sender.sent.map((m) => m.to).sort()).toEqual([...new Set(sender.sent.map((m) => m.to))].sort());
    expect(sender.sent).toHaveLength(8);
    const rows = await db.select().from(notificationsOutbox);
    expect(rows.every((r) => r.status === "sent" && r.sentAt && r.attempts === 1)).toBe(true);
    // a later drain finds nothing
    expect((await drainOutbox(db, sender)).sent).toBe(0);
    expect(sender.sent).toHaveLength(8);
  });

  it("retries with backoff, then marks failed after N attempts", async () => {
    await enqueue("r@example.com");
    const sender = new FakeSender();
    sender.failTimes = 99;
    // default backoff pushes the retry into the future, so an immediate second drain does nothing
    expect(await drainOutbox(db, sender, { maxAttempts: 3 })).toEqual({ sent: 0, retried: 1, failed: 0 });
    let [row] = await db.select().from(notificationsOutbox);
    expect(row).toMatchObject({ status: "pending", attempts: 1, lastError: "smtp down" });
    expect(row!.runAfter.getTime()).toBeGreaterThan(Date.now() + 10_000);
    expect(await drainOutbox(db, sender, { maxAttempts: 3 })).toEqual({ sent: 0, retried: 0, failed: 0 });

    // zero backoff makes the row due again at once: attempt 2 retries, attempt 3 fails it
    const now = () => 0;
    await db.update(notificationsOutbox).set({ runAfter: new Date() });
    expect(await drainOutbox(db, sender, { maxAttempts: 3, backoff: now })).toEqual({ sent: 0, retried: 1, failed: 1 });
    [row] = await db.select().from(notificationsOutbox);
    expect(row).toMatchObject({ status: "failed", attempts: 3, lastError: "smtp down" });
    expect(await drainOutbox(db, sender, { maxAttempts: 3, backoff: now })).toEqual({ sent: 0, retried: 0, failed: 0 });
  });

  it("staff routes: list, resend (audited), preview; scope enforced", async () => {
    const tokenWith = async (scopes: string[]) => {
      const t = generateToken();
      await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
      return { authorization: `Bearer ${t.token}` };
    };
    const reader = await tokenWith(["notifications:read"]);
    const writer = await tokenWith(["notifications:read", "notifications:write"]);
    const id = (await enqueue("route@example.com"))!;
    await drainOutbox(db, new FakeSender());

    const list = await app.inject({ method: "GET", url: "/v1/ops/notifications?status=sent&to=ROUTE", headers: reader });
    expect(list.statusCode).toBe(200);
    expect(list.json().total).toBe(1);
    expect(list.json().items[0]).toMatchObject({ id, template: "order_confirmed", status: "sent" });
    expect((await app.inject({ method: "GET", url: "/v1/ops/notifications?status=failed", headers: reader })).json().total).toBe(0);

    expect((await app.inject({ method: "POST", url: `/v1/ops/notifications/${id}/resend`, headers: reader })).statusCode).toBe(403);
    const resent = await app.inject({ method: "POST", url: `/v1/ops/notifications/${id}/resend`, headers: writer });
    expect(resent.statusCode).toBe(200);
    expect(resent.json()).toMatchObject({ status: "pending", attempts: 0, sentAt: null });
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "notification.resend"));
    expect(audits).toHaveLength(1);
    const sender = new FakeSender();
    await drainOutbox(db, sender);
    expect(sender.sent).toHaveLength(1);

    const prev = await app.inject({ method: "GET", url: "/v1/ops/notifications/preview?template=delivered&locale=fa", headers: reader });
    expect(prev.statusCode).toBe(200);
    expect(prev.json()).toMatchObject({ dir: "rtl" });
    expect(prev.json().html).toContain("<html");
    expect((await app.inject({ method: "GET", url: "/v1/ops/notifications" })).statusCode).toBe(401);
  });

  it("dev mailbox shows the latest emails", async () => {
    const dev = await buildApp({ db, logLevel: "silent", baseUrl: "http://localhost:3000", devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false });
    const { DevMailbox, DevEmailSender } = await import("../src/auth/email.js");
    const mb = new DevMailbox();
    await new DevEmailSender(mb, { info: () => undefined }).sendMail({ to: "x@example.com", subject: "s", html: "<p>h</p>", text: "t" });
    expect(mb.allMail()[0]).toMatchObject({ to: "x@example.com", subject: "s" });
    // The "dump everything" mode is gone: an email is required.
    expect((await dev.inject({ method: "GET", url: "/v1/dev/mailbox", headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).statusCode).toBe(404);
    await dev.close();
  });
});
