import { PgBoss } from "pg-boss";
import { deleteStaleGuests } from "./auth/guest.js";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "@snapremote/db";
import { sql } from "drizzle-orm";
import type { MailSender } from "./auth/email.js";
import { drainOutbox } from "./notifications/drain.js";
import { webPushSenderFromEnv } from "./notifications/push.js";
import { getRails } from "./payments/rails.js";
import { reconcileOrphanCaptures, reconcilePendingRefunds } from "./payments/service.js";
import { runReconciliation } from "./finance/reconcile.js";
import { evaluateAlerts } from "./alerts/engine.js";
import { reconcileCancelRefunds } from "./orders/service.js";
import { expirePromoCredits } from "./wallet/service.js";
import { pollOpenInvoices } from "./payments/crypto-settle.js";
import { sweepExpiredOrders } from "./orders/expiry.js";
import { pruneRateLimitHits } from "./rate-limit.js";
import { pruneAnalytics } from "./analytics/service.js";
import { purgeRequestPii } from "./routes/requests.js";
import { runDueCycles } from "./subscriptions/service.js";

export const HEARTBEAT_QUEUE = "heartbeat";
export const NOTIFICATIONS_DRAIN_QUEUE = "notifications-drain";
export const REFUND_RECONCILE_QUEUE = "refund-reconcile";
export const SUBSCRIPTIONS_CYCLE_QUEUE = "subscriptions-cycle";
export const ALERTS_EVALUATE_QUEUE = "alerts-evaluate";
export const CRYPTO_POLL_QUEUE = "crypto-invoice-poll";
export const FIN_RECONCILE_QUEUE = "fin-reconcile";
export const ORDER_EXPIRY_QUEUE = "order-expiry";
export const RATE_LIMIT_PRUNE_QUEUE = "rate-limit-prune";
export const ANALYTICS_RETENTION_QUEUE = "analytics-retention";
export const GUEST_CLEANUP_QUEUE = "guest-cleanup";
export const REQUESTS_PURGE_QUEUE = "product-requests-purge";
export const WALLET_EXPIRY_QUEUE = "wallet-promo-expiry";

export interface WorkerDeps {
  databaseUrl: string;
  log: FastifyBaseLogger;
  db: Db;
  mail: MailSender;
}

export async function startWorker({ databaseUrl, log, db, mail }: WorkerDeps): Promise<PgBoss> {
  const boss = new PgBoss(databaseUrl);
  // Web Push is on only when VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are all set.
  const push = webPushSenderFromEnv();
  if (!push) log.info("web push disabled (VAPID keys not set)");
  boss.on("error", (err) => log.error({ err }, "pg-boss error"));
  await boss.start();
  await boss.createQueue(HEARTBEAT_QUEUE);
  await boss.work(HEARTBEAT_QUEUE, async (jobs) => {
    log.info({ jobs: jobs.length }, "worker heartbeat");
  });
  await boss.schedule(HEARTBEAT_QUEUE, "* * * * *");
  // Outbox drain: every minute from pg-boss cron. Rows are locked per row, so overlapping runs are safe.
  await boss.createQueue(NOTIFICATIONS_DRAIN_QUEUE);
  await boss.work(NOTIFICATIONS_DRAIN_QUEUE, async () => {
    const r = await drainOutbox(db, mail, { log, push });
    if (r.sent || r.retried || r.failed) log.info(r, "notifications drained");
  });
  await boss.schedule(NOTIFICATIONS_DRAIN_QUEUE, "* * * * *");
  // Refunds stuck pending at the provider are re-polled every 5 minutes (idempotent per refund).
  await boss.createQueue(REFUND_RECONCILE_QUEUE);
  await boss.work(REFUND_RECONCILE_QUEUE, async () => {
    const rails = getRails();
    const r = await reconcilePendingRefunds(db, rails, { log });
    // Cancelled deliveries whose refund was lost, and captures that landed on a closed order.
    const c = await reconcileCancelRefunds(db, rails, { log });
    const o = await reconcileOrphanCaptures(db, rails, { log });
    if (r.checked || c.checked || o.checked) log.info({ pending: r, cancelled: c, orphans: o }, "refunds reconciled");
    const review = r.needsReview + c.needsReview + o.needsReview;
    if (review > 0) log.warn({ needsReview: review, pendingRefunds: r.needsReview, cancelRefunds: c.needsReview, orphanCaptures: o.needsReview }, "refund reconcile: rows need manual review");
  });
  await boss.schedule(REFUND_RECONCILE_QUEUE, "*/5 * * * *");
  // Daily financial reconciliation (wallets vs ledger, processor vs ledger, trial balance); a mismatch raises a critical alert.
  await boss.createQueue(FIN_RECONCILE_QUEUE);
  await boss.work(FIN_RECONCILE_QUEUE, async () => {
    const { run } = await runReconciliation(db, { trigger: "cron", actor: null });
    await evaluateAlerts(db, { force: true, log });
    log.info({ runId: run.id, status: run.status, mismatches: run.mismatches }, "reconciliation run");
  });
  await boss.schedule(FIN_RECONCILE_QUEUE, "15 3 * * *");
  // A fresh deploy (or a box that missed 03:15) has no recent run, which raises reconciliation:stale until the
  // next night. Queue one run now; the singleton key stops several workers starting together from each queueing one.
  const recent = await db.execute(sql`select 1 from reconciliation_runs where created_at > now() - interval '26 hours' limit 1`);
  if (recent.rows.length === 0) await boss.send(FIN_RECONCILE_QUEUE, {}, { singletonKey: "fin-reconcile-startup", singletonSeconds: 3600 });
  // Recurring orders: each cycle's order is created through checkout 3 days before delivery. Idempotent per (subscription, date).
  await boss.createQueue(SUBSCRIPTIONS_CYCLE_QUEUE);
  await boss.work(SUBSCRIPTIONS_CYCLE_QUEUE, async () => {
    const r = await runDueCycles(db, getRails(), { log });
    if (r.ordered || r.blocked || r.failed || r.retry) log.info(r, "subscription cycles processed");
  });
  await boss.schedule(SUBSCRIPTIONS_CYCLE_QUEUE, "*/15 * * * *");
  // Alert rules: every 5 minutes. Dedup keys make the run idempotent; an advisory lock serialises overlapping runs.
  await boss.createQueue(ALERTS_EVALUATE_QUEUE);
  await boss.work(ALERTS_EVALUATE_QUEUE, async () => {
    // Each rule runs in its own savepoint and try/catch (logged with log.error): one failing rule does not roll back the others.
    const r = await evaluateAlerts(db, { log });
    if (r.created || r.autoResolved) log.info({ created: r.created, updated: r.updated, autoResolved: r.autoResolved }, "alerts evaluated");
  });
  await boss.schedule(ALERTS_EVALUATE_QUEUE, "*/5 * * * *");
  // Promotional wallet credit past its expiry: each lot expires once (posting key per lot), so overlapping runs are safe.
  await boss.createQueue(WALLET_EXPIRY_QUEUE);
  await boss.work(WALLET_EXPIRY_QUEUE, async () => {
    const r = await expirePromoCredits(db);
    if (r.lots) log.info({ lots: r.lots, expiredMinor: r.expiredMinor.toString() }, "promo wallet credit expired");
  });
  await boss.schedule(WALLET_EXPIRY_QUEUE, "*/15 * * * *");
  // Unpaid orders past the TTL (setting orders.expiry) are expired; row locks with skip-locked make overlapping runs and payments safe.
  await boss.createQueue(ORDER_EXPIRY_QUEUE);
  await boss.work(ORDER_EXPIRY_QUEUE, async () => {
    const r = await sweepExpiredOrders(db, { log });
    if (r.expired) log.info(r, "unpaid orders expired");
  });
  await boss.schedule(ORDER_EXPIRY_QUEUE, "*/10 * * * *");
  // Fallback for a missed crypto webhook: re-reads every open invoice at the provider. Idempotent with the webhook.
  await boss.createQueue(CRYPTO_POLL_QUEUE);
  await boss.work(CRYPTO_POLL_QUEUE, async () => {
    const rails = getRails();
    if (!rails.has("crypto")) return;
    const r = await pollOpenInvoices(db, rails, { log });
    if (r.changed || r.failed) log.info(r, "crypto invoices polled");
  });
  await boss.schedule(CRYPTO_POLL_QUEUE, "* * * * *");
  // Drop rate-limit hits older than a day so the table stays small.
  await boss.createQueue(RATE_LIMIT_PRUNE_QUEUE);
  await boss.work(RATE_LIMIT_PRUNE_QUEUE, async () => {
    await pruneRateLimitHits(db);
  });
  await boss.schedule(RATE_LIMIT_PRUNE_QUEUE, "7 * * * *");
  // Analytics events are kept 180 days, then deleted.
  await boss.createQueue(ANALYTICS_RETENTION_QUEUE);
  await boss.work(ANALYTICS_RETENTION_QUEUE, async () => {
    const n = await pruneAnalytics(db);
    if (n) log.info({ n }, "analytics events pruned");
  });
  await boss.schedule(ANALYTICS_RETENTION_QUEUE, "17 3 * * *");
  // Guest checkout sessions that never placed an order are deleted after 30 days.
  await boss.createQueue(GUEST_CLEANUP_QUEUE);
  await boss.work(GUEST_CLEANUP_QUEUE, async () => {
    const n = await deleteStaleGuests(db, 30);
    if (n) log.info({ deleted: n }, "stale guest users deleted");
  });
  await boss.schedule(GUEST_CLEANUP_QUEUE, "23 3 * * *");
  // Product-request and contact-form personal data is purged on a schedule (365 days identity, 180 days contact text).
  await boss.createQueue(REQUESTS_PURGE_QUEUE);
  await boss.work(REQUESTS_PURGE_QUEUE, async () => {
    const n = await purgeRequestPii(db);
    if (n) log.info({ purged: n }, "product request personal data purged");
  });
  await boss.schedule(REQUESTS_PURGE_QUEUE, "41 3 * * *");
  return boss;
}
