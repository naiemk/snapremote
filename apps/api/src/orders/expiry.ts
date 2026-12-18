import { orderEvents, orders, paymentIntents, settings, type Db } from "@snapremote/db";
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
 * Expires unpaid orders (draft or awaiting_payment, compliance-held ones included) older than the TTL.
 * An order that already has any payment (e.g. a partial wallet payment) is skipped: its money needs a human or a refund, not a silent expiry.
 * Each order is its own transaction and row lock (`for update skip locked`): an order being paid (recordCapture, wallet pay, createPaymentIntent lock it
 * first) is skipped and picked up by a later run if it is still unpaid. A payment that captures after expiry lands on a non-payable order:
 * recordCapture books it and the existing orphan path refunds it in full.
 * Idempotent; safe to run concurrently.
 */
export async function sweepExpiredOrders(db: Db, opts: { now?: Date; ttlHours?: number } = {}): Promise<{ expired: number; ttlHours: number }> {
  const ttlHours = opts.ttlHours ?? (await loadOrderExpirySettings(db)).unpaidOrderTtlHours;
  const cutoff = new Date((opts.now ?? new Date()).getTime() - ttlHours * 3600 * 1000);
  const stale = and(inArray(orders.state, ["draft", "awaiting_payment"]), lt(orders.createdAt, cutoff), sql`not exists (select 1 from payments p where p.order_id = ${orders.id})`);
  let expired = 0;
  const seen = new Set<string>();
  for (;;) {
    const ids = (await db.select({ id: orders.id }).from(orders).where(stale).orderBy(orders.createdAt).limit(BATCH)).map((r) => r.id).filter((id) => !seen.has(id));
    if (ids.length === 0) break;
    for (const id of ids) {
      seen.add(id);
      const done = await db.transaction(async (tx) => {
        const [o] = await tx.select().from(orders).where(and(eq(orders.id, id), stale)).for("update", { skipLocked: true });
        if (!o) return false;
        // Close open payment intents so a later capture on them is refused (or, if it lands anyway, refunded as an orphan).
        await tx.update(paymentIntents).set({ state: "expired", updatedAt: new Date() }).where(and(eq(paymentIntents.orderId, o.id), inArray(paymentIntents.state, ["created", "pending"])));
        await tx.update(orders).set({ state: "expired", complianceHold: false, version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, o.id));
        await tx.insert(orderEvents).values({ orderId: o.id, type: "order_state_changed", fromState: o.state, toState: "expired", actorType: "system", data: { note: `unpaid for more than ${ttlHours}h` } });
        await recordAudit(tx, { actor: null, system: true, action: "order.expire", entityType: "order", entityId: o.id, before: { state: o.state, complianceHold: o.complianceHold }, after: { state: "expired", ttlHours } });
        return true;
      });
      if (done) expired++;
    }
    if (ids.length < BATCH) break;
  }
  return { expired, ttlHours };
}
