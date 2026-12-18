import type { FastifyBaseLogger } from "fastify";
import { cryptoInvoices, orderEvents, orders, paymentIntents, payments, settings, type Db } from "@snapremote/db";
import type { OrderExpirySettings } from "@snapremote/schemas";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { recordAudit, type DbExec } from "../audit.js";

export const ORDER_EXPIRY_KEY = "orders.expiry";
export const DEFAULT_UNPAID_TTL_HOURS = 48;
const BATCH = 100;

export async function loadOrderExpirySettings(db: Pick<DbExec, "select">): Promise<OrderExpirySettings> {
  const [row] = await db.select().from(settings).where(eq(settings.key, ORDER_EXPIRY_KEY)).limit(1);
  const h = (row?.value as Partial<OrderExpirySettings> | undefined)?.unpaidOrderTtlHours;
  return { unpaidOrderTtlHours: typeof h === "number" && h >= 1 ? h : DEFAULT_UNPAID_TTL_HOURS };
}

export async function saveOrderExpirySettings(db: Pick<DbExec, "insert">, s: OrderExpirySettings): Promise<void> {
  await db.insert(settings).values({ key: ORDER_EXPIRY_KEY, value: s }).onConflictDoUpdate({ target: settings.key, set: { value: s, updatedAt: new Date() } });
}

/**
 * Expires unpaid orders (draft or awaiting_payment) older than the TTL. Skipped: compliance-held orders (a human decides), subscription cycle orders,
 * orders with a live payment intent (created/pending and not yet expired), and orders with any payment (a partial wallet payment needs a human or a refund).
 * Each order is its own transaction and row lock (`for update skip locked`). Under the lock the payments are re-read in a separate statement, and the order's
 * intents are locked skip-locked too (recordCapture locks intent then order, so waiting on an intent could deadlock); any intent we cannot lock means a payer
 * is active and the order is skipped. A payment that captures after expiry lands on a non-payable order: recordCapture books it and the orphan path refunds it.
 * Idempotent; safe to run concurrently. One failing order is logged and does not stop the run.
 */
export async function sweepExpiredOrders(db: Db, opts: { now?: Date; ttlHours?: number; log?: Pick<FastifyBaseLogger, "warn"> } = {}): Promise<{ expired: number; ttlHours: number }> {
  const ttlHours = opts.ttlHours ?? (await loadOrderExpirySettings(db)).unpaidOrderTtlHours;
  const cutoff = new Date((opts.now ?? new Date()).getTime() - ttlHours * 3600 * 1000);
  const stale = and(
    inArray(orders.state, ["draft", "awaiting_payment"]),
    lt(orders.createdAt, cutoff),
    eq(orders.complianceHold, false),
    sql`not exists (select 1 from subscription_cycles c where c.order_id = ${orders.id})`,
    sql`not exists (select 1 from payment_intents i where i.order_id = ${orders.id} and i.state in ('created','pending') and i.expires_at > now())`,
  );
  const unpaid = and(stale, sql`not exists (select 1 from payments p where p.order_id = ${orders.id})`);
  const partial = (await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(stale, sql`exists (select 1 from payments p where p.order_id = ${orders.id})`)))[0]?.n ?? 0;
  if (partial > 0) opts.log?.warn({ count: partial }, "order expiry: stale orders skipped because they have a partial payment");
  let expired = 0;
  const seen = new Set<string>();
  for (;;) {
    const rows = await db.select({ id: orders.id }).from(orders).where(unpaid).orderBy(orders.createdAt).limit(BATCH);
    const ids = rows.map((r) => r.id).filter((id) => !seen.has(id));
    if (ids.length === 0) break;
    for (const id of ids) {
      seen.add(id);
      try {
        const done = await db.transaction(async (tx) => {
          const [o] = await tx.select().from(orders).where(and(eq(orders.id, id), stale)).for("update", { skipLocked: true });
          if (!o) return false;
          // Re-check payments now that the order lock is held (the snapshot above may be stale).
          const [pay] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.orderId, o.id)).limit(1);
          if (pay) return false;
          // Lock every intent without waiting; an intent held by a payer means a capture is in flight.
          const locked = await tx.select({ id: paymentIntents.id }).from(paymentIntents).where(eq(paymentIntents.orderId, o.id)).for("update", { skipLocked: true });
          const [all] = await tx.select({ n: sql<number>`count(*)::int` }).from(paymentIntents).where(eq(paymentIntents.orderId, o.id));
          if (locked.length !== (all?.n ?? 0)) return false;
          // Same for open crypto invoices: crypto settle locks the invoice before the intent/order, so never wait on one.
          const openInv = sql`${cryptoInvoices.state} = 'open' and ${cryptoInvoices.intentId} in (select id from payment_intents where order_id = ${o.id})`;
          const lockedInv = await tx.select({ id: cryptoInvoices.id }).from(cryptoInvoices).where(openInv).for("update", { skipLocked: true });
          const [allInv] = await tx.select({ n: sql<number>`count(*)::int` }).from(cryptoInvoices).where(openInv);
          if (lockedInv.length !== (allInv?.n ?? 0)) return false;
          // Close open payment intents so a later capture on them is refused (or, if it lands anyway, refunded as an orphan).
          await tx.update(paymentIntents).set({ state: "expired", updatedAt: new Date() }).where(and(eq(paymentIntents.orderId, o.id), inArray(paymentIntents.state, ["created", "pending"])));
          await tx
            .update(cryptoInvoices)
            .set({ state: "expired", updatedAt: new Date(), expiresAt: sql`least(${cryptoInvoices.expiresAt}, now())` })
            .where(and(eq(cryptoInvoices.state, "open"), sql`${cryptoInvoices.intentId} in (select id from payment_intents where order_id = ${o.id} and rail = 'crypto')`));
          await tx.update(orders).set({ state: "expired", version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, o.id));
          await tx.insert(orderEvents).values({ orderId: o.id, type: "order_state_changed", fromState: o.state, toState: "expired", actorType: "system", data: { note: `unpaid for more than ${ttlHours}h` } });
          await recordAudit(tx, { actor: null, system: true, action: "order.expire", entityType: "order", entityId: o.id, before: { state: o.state }, after: { state: "expired", ttlHours } });
          return true;
        });
        if (done) expired++;
      } catch (err) {
        opts.log?.warn({ err: (err as Error).message, orderId: id }, "order expiry: failed to expire order");
      }
    }
    if (rows.length < BATCH) break;
  }
  return { expired, ttlHours };
}
