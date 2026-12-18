import { deliveries, fulfillmentClaims, fulfillmentTasks, orderEvents, orders, proofsOfDelivery, receiptCaptures, type Db } from "@snapremote/db";
import { canTransition } from "@snapremote/schemas";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { recordAudit } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DeliveryRow = typeof deliveries.$inferSelect;
type DState = DeliveryRow["state"];

/** Order states in which deliveries may move through fulfilment (partially_refunded: some deliveries were cancelled and refunded). */
const FULFILLABLE_ORDER_STATES = new Set(["paid", "in_progress", "partially_refunded"]);

/** Fulfilment starts this long before the delivery day. */
const TASK_LEAD_MS = 12 * 3600 * 1000;

export interface TransitionArgs {
  deliveryId: string;
  to: DState;
  actor: Principal | null;
  note?: string;
  /** Extra data stored on the order event. */
  data?: Record<string, unknown>;
}

async function latestTask(tx: Tx, deliveryId: string) {
  const [t] = await tx.select().from(fulfillmentTasks).where(eq(fulfillmentTasks.deliveryId, deliveryId)).orderBy(desc(fulfillmentTasks.attempt)).limit(1).for("update");
  return t ?? null;
}

async function openTask(tx: Tx, d: DeliveryRow): Promise<void> {
  const [m] = await tx.select({ n: sql<number>`coalesce(max(${fulfillmentTasks.attempt}), 0)::int` }).from(fulfillmentTasks).where(eq(fulfillmentTasks.deliveryId, d.id));
  const deadline = new Date(new Date(`${d.deliveryDate}T00:00:00Z`).getTime() - TASK_LEAD_MS);
  await tx.insert(fulfillmentTasks).values({ deliveryId: d.id, attempt: (m?.n ?? 0) + 1, deadlineAt: deadline });
}

/**
 * The one place a delivery changes state. Checks the explicit transition table (illegal -> 409), the guards
 * (claim before placing, proof of delivery before delivered), keeps the fulfilment task in step, writes an
 * order event and an audit row, and re-derives the order state. Runs in the caller's transaction.
 */
export async function transitionDelivery(tx: Tx, a: TransitionArgs): Promise<{ delivery: DeliveryRow; from: DState }> {
  const [d] = await tx.select().from(deliveries).where(eq(deliveries.id, a.deliveryId)).for("update");
  if (!d) throw new ApiError(404, "not_found", "Delivery not found");
  const from = d.state;
  if (!canTransition(from, a.to)) throw new ApiError(409, "illegal_transition", `A delivery cannot go from ${from} to ${a.to}`);
  if (a.to !== "cancelled") {
    // Nothing ships unless the order is paid. scheduled -> to_place is the payment hook only (system actor).
    if (from === "scheduled" && a.actor) throw new ApiError(409, "illegal_transition", "A delivery enters the fulfilment queue only when its order is paid");
    const [o] = await tx.select({ state: orders.state }).from(orders).where(eq(orders.id, d.orderId)).limit(1);
    if (!o || !FULFILLABLE_ORDER_STATES.has(o.state)) throw new ApiError(409, "order_not_paid", `Order is ${o?.state ?? "missing"}; fulfilment needs a paid order`);
  }

  const task = await latestTask(tx, d.id);
  if (a.to === "placed_with_vendor") {
    const [claim] = task ? await tx.select().from(fulfillmentClaims).where(and(eq(fulfillmentClaims.taskId, task.id), isNull(fulfillmentClaims.releasedAt))).limit(1) : [];
    if (!claim) throw new ApiError(409, "not_claimed", "Claim the delivery before placing it with a vendor");
  }
  if (a.to === "reconciled") {
    // Reconciled means COGS was booked from a vendor receipt; advance_delivery must not skip that.
    const [rc] = await tx.select({ id: receiptCaptures.id }).from(receiptCaptures).where(eq(receiptCaptures.deliveryId, d.id)).limit(1);
    if (!rc) throw new ApiError(409, "receipt_required", "Capture the vendor receipt before reconciling the delivery");
  }
  if (a.to === "delivered") {
    const [pod] = await tx.select({ id: proofsOfDelivery.id }).from(proofsOfDelivery).where(eq(proofsOfDelivery.deliveryId, d.id)).limit(1);
    if (!pod) throw new ApiError(409, "pod_required", "Attach a proof-of-delivery photo before marking delivered");
  }

  const [row] = await tx.update(deliveries).set({ state: a.to, updatedAt: new Date() }).where(eq(deliveries.id, d.id)).returning();
  if (task) {
    const now = new Date();
    if (a.to === "placed_with_vendor") await tx.update(fulfillmentTasks).set({ state: "placed", placedAt: now, updatedAt: now }).where(eq(fulfillmentTasks.id, task.id));
    else if (a.to === "reconciled") await tx.update(fulfillmentTasks).set({ state: "reconciled", updatedAt: now }).where(eq(fulfillmentTasks.id, task.id));
    else if (a.to === "delivered" || a.to === "cancelled" || a.to === "vendor_failed") {
      await tx.update(fulfillmentTasks).set({ state: "closed", updatedAt: now }).where(eq(fulfillmentTasks.id, task.id));
      await tx.update(fulfillmentClaims).set({ releasedAt: now }).where(and(eq(fulfillmentClaims.taskId, task.id), isNull(fulfillmentClaims.releasedAt)));
    }
  }
  if (a.to === "to_place") await openTask(tx, row!);

  await tx.insert(orderEvents).values({
    orderId: d.orderId,
    deliveryId: d.id,
    type: "delivery_state_changed",
    fromState: from,
    toState: a.to,
    actorId: a.actor?.id ?? null,
    actorType: a.actor?.type ?? "system",
    data: { ...(a.data ?? {}), ...(a.note ? { note: a.note } : {}) },
  });
  await recordAudit(tx, {
    actor: a.actor,
    action: "delivery.transition",
    entityType: "delivery",
    entityId: d.id,
    before: { state: from },
    after: { state: a.to, orderId: d.orderId, ...(a.note ? { note: a.note } : {}) },
  });
  await syncOrderState(tx, d.orderId, a.actor);
  return { delivery: row!, from };
}

/**
 * Derives the order state from its deliveries. Only paid / in_progress / partially_refunded orders move here (a
 * partial cancel must not stop the rest from reaching in_progress / completed); refunded and the pre-payment
 * states belong to the payment code.
 */
export async function syncOrderState(tx: Tx, orderId: string, actor: Principal | null): Promise<string> {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!o) throw new ApiError(404, "not_found", "Order not found");
  if (o.state !== "paid" && o.state !== "in_progress" && o.state !== "partially_refunded") return o.state;
  const ds = await tx.select({ state: deliveries.state }).from(deliveries).where(eq(deliveries.orderId, orderId));
  const states = ds.map((d) => d.state);
  const allTerminal = states.every((s) => s === "delivered" || s === "cancelled");
  let next: (typeof orders.$inferSelect)["state"] = o.state;
  // Fulfilment progress is derived independent of refund state; a refund-state order is never moved to cancelled here.
  if (states.length && states.every((s) => s === "cancelled")) next = o.state === "partially_refunded" ? o.state : "cancelled";
  else if (allTerminal && states.some((s) => s === "delivered")) next = "completed";
  else if (states.some((s) => s !== "scheduled" && s !== "to_place" && s !== "cancelled")) next = "in_progress";
  if (next === o.state) return o.state;
  await tx.update(orders).set({ state: next, version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, orderId));
  await tx.insert(orderEvents).values({ orderId, type: "order_state_changed", fromState: o.state, toState: next, actorId: actor?.id ?? null, actorType: actor?.type ?? "system" });
  await recordAudit(tx, { actor, action: "order.transition", entityType: "order", entityId: orderId, before: { state: o.state }, after: { state: next } });
  return next;
}

/** Payment captured: every delivery still waiting for payment enters the fulfilment queue (scheduled -> to_place). */
export async function releaseToFulfilment(tx: Tx, orderId: string): Promise<void> {
  const ds = await tx.select({ id: deliveries.id, state: deliveries.state }).from(deliveries).where(eq(deliveries.orderId, orderId));
  for (const d of ds) if (d.state === "scheduled") await transitionDelivery(tx, { deliveryId: d.id, to: "to_place", actor: null, note: "payment captured" });
}
