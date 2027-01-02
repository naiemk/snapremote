import {
  addresses,
  cartDeliveries,
  cartItems,
  carts,
  deliveries,
  orders,
  productVariants,
  products,
  recipients,
  subscriptionCycles,
  subscriptionItems,
  subscriptions,
  users,
  type Db,
} from "@snapremote/db";
import { currencyForCountry } from "@snapremote/money";
import { fakeAllowedForUser } from "../payments/fake-gate.js";
import { addDays, nextDateFor, SUBSCRIPTION_LEAD_DAYS, type OpsSubscriptionDto, type SubscriptionDto } from "@snapremote/schemas";
import type { EmailLocale } from "@snapremote/emails";
import { and, asc, desc, eq, inArray, isNull, lte, ne, notInArray, sql } from "drizzle-orm";
import { recordAudit, type DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { orderMailTarget } from "../notifications/order-mail.js";
import { enqueueNotification } from "../notifications/enqueue.js";
import { serviceCheck } from "../routes/recipients.js";
import { assertPoliciesAccepted } from "../compliance/service.js";
import { createOrder, createQuote } from "../orders/service.js";
import { priceVariants, validateDeliveryTarget } from "../orders/pricing.js";
import { capturePayment } from "../payments/service.js";
import type { Rails } from "../payments/rails.js";
import type { Tx } from "../orders/machine.js";

type Sub = typeof subscriptions.$inferSelect;
type Cycle = typeof subscriptionCycles.$inferSelect;
export type Cadence = "weekly" | "biweekly" | "monthly";
export interface Logger {
  info: (o: object, m: string) => void;
  warn: (o: object, m: string) => void;
}

/** A processing claim older than this is considered abandoned (the worker died) and can be re-claimed. */
export const CLAIM_STALE_MS = 10 * 60 * 1000;
export const MAX_CYCLE_ATTEMPTS = 3;
/** This many failed cycles in a row pause the subscription (pause_reason 'failures'). */
export const MAX_FAILED_CYCLES = 3;

// ---- dates (calendar arithmetic lives in @snapremote/schemas so the shop uses the same rules) ------------------------
export { addDays, addMonth, nextDateFor } from "@snapremote/schemas";
export const ymd = (d: Date) => d.toISOString().slice(0, 10);

// ---- read model --------------------------------------------------------------------------------------------------
async function toDtos(db: Db, subs: Sub[]): Promise<SubscriptionDto[]> {
  if (!subs.length) return [];
  const ids = subs.map((s) => s.id);
  const items = await db
    .select({ subscriptionId: subscriptionItems.subscriptionId, variantId: subscriptionItems.variantId, qty: subscriptionItems.qty, sku: productVariants.sku, name: products.slug })
    .from(subscriptionItems)
    .innerJoin(productVariants, eq(productVariants.id, subscriptionItems.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(inArray(subscriptionItems.subscriptionId, ids))
    .orderBy(asc(productVariants.sku));
  const cycles = await db.select().from(subscriptionCycles).where(inArray(subscriptionCycles.subscriptionId, ids)).orderBy(desc(subscriptionCycles.cycleDate));
  const recs = await db.select({ id: recipients.id, name: recipients.name }).from(recipients).where(inArray(recipients.id, subs.map((s) => s.recipientId)));
  const addrs = await db.select({ id: addresses.id, country: addresses.countryCode }).from(addresses).where(inArray(addresses.id, subs.map((s) => s.addressId)));
  return subs.map((s) => ({
    id: s.id,
    status: s.status as SubscriptionDto["status"],
    cadence: s.cadence as Cadence,
    nextDate: s.nextDate,
    recipientId: s.recipientId,
    recipientName: recs.find((r) => r.id === s.recipientId)?.name ?? "",
    addressId: s.addressId,
    windowId: s.windowId,
    countryCode: addrs.find((a) => a.id === s.addressId)?.country ?? "",
    giftMessage: s.giftMessage,
    substitutionRule: s.substitutionRule,
    pausedBy: (s.pausedBy as SubscriptionDto["pausedBy"]) ?? null,
    pauseReason: s.pauseReason,
    items: items.filter((i) => i.subscriptionId === s.id).map((i) => ({ variantId: i.variantId, sku: i.sku, name: i.name, qty: i.qty })),
    cycles: cycles
      .filter((c) => c.subscriptionId === s.id)
      .slice(0, 6)
      .map((c) => ({ cycleDate: c.cycleDate, status: c.status as Cycle["status"] as SubscriptionDto["cycles"][number]["status"], orderId: c.orderId, paymentState: c.paymentState as "captured" | "awaiting_payment" | null, errorCode: c.errorCode })),
    createdAt: s.createdAt.toISOString(),
  }));
}

export async function subscriptionDto(db: Db, id: string): Promise<SubscriptionDto> {
  const [s] = await db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1);
  if (!s) throw new ApiError(404, "not_found", "Subscription not found");
  return (await toDtos(db, [s]))[0]!;
}

export async function listOwn(db: Db, uid: string, p: { limit: number; offset: number }): Promise<SubscriptionDto[]> {
  const rows = await db.select().from(subscriptions).where(eq(subscriptions.userId, uid)).orderBy(desc(subscriptions.createdAt)).limit(p.limit).offset(p.offset);
  return toDtos(db, rows);
}

export async function getOwn(db: Db, uid: string, id: string): Promise<SubscriptionDto> {
  const [s] = await db.select().from(subscriptions).where(and(eq(subscriptions.id, id), eq(subscriptions.userId, uid))).limit(1);
  if (!s) throw new ApiError(404, "not_found", "Subscription not found");
  return (await toDtos(db, [s]))[0]!;
}

async function withEmail(db: Db, dtos: SubscriptionDto[]): Promise<OpsSubscriptionDto[]> {
  if (!dtos.length) return [];
  const subs = await db.select({ id: subscriptions.id, userId: subscriptions.userId, email: users.email }).from(subscriptions).innerJoin(users, eq(users.id, subscriptions.userId)).where(inArray(subscriptions.id, dtos.map((d) => d.id)));
  return dtos.map((d) => {
    const m = subs.find((s) => s.id === d.id)!;
    return { ...d, userId: m.userId, userEmail: m.email };
  });
}

export async function listOps(db: Db, f: { status?: string; userId?: string; limit: number; offset: number }): Promise<OpsSubscriptionDto[]> {
  const conds = [f.status ? eq(subscriptions.status, f.status) : undefined, f.userId ? eq(subscriptions.userId, f.userId) : undefined].filter((c) => c !== undefined);
  const rows = await db.select().from(subscriptions).where(conds.length ? and(...conds) : undefined).orderBy(desc(subscriptions.createdAt)).limit(f.limit).offset(f.offset);
  return withEmail(db, await toDtos(db, rows));
}

export async function getOps(db: Db, id: string): Promise<OpsSubscriptionDto> {
  return (await withEmail(db, [await subscriptionDto(db, id)]))[0]!;
}

// ---- mutations ---------------------------------------------------------------------------------------------------
/** Locks the subscription row; pass uid to scope to the owner (foreign ids are a 404). Serialises with the cycle job. */
async function lockSub(tx: Tx, id: string, uid?: string): Promise<Sub> {
  const [s] = await tx.select().from(subscriptions).where(uid ? and(eq(subscriptions.id, id), eq(subscriptions.userId, uid)) : eq(subscriptions.id, id)).for("update");
  if (!s) throw new ApiError(404, "not_found", "Subscription not found");
  return s;
}

async function checkItems(db: Db | Tx, country: string, items: { variantId: string; qty: number }[]) {
  const ids = items.map((i) => i.variantId);
  if (new Set(ids).size !== ids.length) throw new ApiError(422, "duplicate_item", "Each item can appear once");
  const priced = await priceVariants(db, country, ids);
  for (const i of items) if (!priced.get(i.variantId)) throw new ApiError(409, "item_unavailable", "An item is not available for this delivery");
}

/** The first valid delivery date on or after `date` for this subscription's address, and the window to use (an active one of the area when the saved one is gone). */
async function settle(db: DbExec, sub: Sub, date: string): Promise<{ date: string; windowId: string | null }> {
  const [addr] = await db.select().from(addresses).where(eq(addresses.id, sub.addressId)).limit(1);
  if (!addr) return { date, windowId: sub.windowId };
  const sc = await serviceCheck(db, addr.countryCode, addr.lat === null ? null : Number(addr.lat), addr.lng === null ? null : Number(addr.lng), addr.fields as Record<string, unknown>);
  // Not served (or the country is off): keep the plain cadence date, the cycle itself records the failure.
  if (!sc.served) return { date, windowId: sub.windowId };
  const windowId = sc.deliveryWindows.some((w) => w.id === sub.windowId) ? sub.windowId : (sc.deliveryWindows[0]?.id ?? null);
  let d = date;
  if (sc.deliveryDays.length) for (let i = 0; i < 7 && !sc.deliveryDays.some((x) => x.weekday === new Date(`${d}T00:00:00Z`).getUTCDay()); i++) d = addDays(d, 1);
  return { date: d, windowId };
}

/** Throws unless windowId is an active window of the address's service area (null only when the area has none). */
async function checkWindow(db: DbExec, addressId: string, windowId: string | null) {
  const [addr] = await db.select().from(addresses).where(eq(addresses.id, addressId)).limit(1);
  if (!addr) return;
  const sc = await serviceCheck(db, addr.countryCode, addr.lat === null ? null : Number(addr.lat), addr.lng === null ? null : Number(addr.lng), addr.fields as Record<string, unknown>);
  if (!sc.served) return;
  if (windowId === null) {
    if (sc.deliveryWindows.length) throw new ApiError(409, "window_required", "Choose a delivery window");
  } else if (!sc.deliveryWindows.some((w) => w.id === windowId)) throw new ApiError(409, "invalid_window", "That delivery window is not available for this area");
}

export interface CreateArgs {
  recipientId: string;
  addressId: string;
  windowId?: string;
  cadence: Cadence;
  firstDeliveryDate: string;
  items: { variantId: string; qty: number }[];
  giftMessage?: string;
  substitutionRule: "best_match" | "contact_me" | "refund";
  idempotencyKey: string;
}

export async function createSubscription(db: Db, uid: string, a: CreateArgs): Promise<{ id: string; replayed: boolean }> {
  const [existing] = await db.select().from(subscriptions).where(and(eq(subscriptions.userId, uid), eq(subscriptions.idempotencyKey, a.idempotencyKey))).limit(1);
  if (existing) return { id: existing.id, replayed: true };
  await assertPoliciesAccepted(db, uid);
  // Roll the requested date forward to a day (and window) the area delivers, as every later cycle is; then the same rules as checkout.
  const first = await settle(db, { addressId: a.addressId, windowId: a.windowId ?? null } as Sub, a.firstDeliveryDate);
  const firstDate = first.date;
  const target = await validateDeliveryTarget(db, uid, { recipientId: a.recipientId, addressId: a.addressId, deliveryDate: firstDate, windowId: first.windowId });
  await checkItems(db, target.countryCode, a.items);
  try {
    const id = await db.transaction(async (tx) => {
      // Serialises concurrent creates for the same buyer, recipient and date so the clash check below cannot be raced.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sub-first:${uid}:${a.recipientId}:${firstDate}`}))`);
      // The cart's own one-off delivery on that date is a separate order: a first cycle on the same day would deliver twice.
      const [clash] = await tx
        .select({ id: orders.id })
        .from(deliveries)
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .where(and(eq(orders.userId, uid), eq(deliveries.recipientId, a.recipientId), eq(deliveries.deliveryDate, firstDate), ne(deliveries.state, "cancelled"), notInArray(orders.state, ["cancelled", "expired"])))
        .limit(1);
      if (clash) throw new ApiError(409, "delivery_date_taken", "You already have an order for this recipient on that date. Start the subscription on the next delivery date instead.");
      const [s] = await tx
        .insert(subscriptions)
        .values({ userId: uid, recipientId: a.recipientId, addressId: a.addressId, windowId: target.windowId, cadence: a.cadence, nextDate: firstDate, giftMessage: a.giftMessage ?? null, substitutionRule: a.substitutionRule, idempotencyKey: a.idempotencyKey })
        .returning();
      await tx.insert(subscriptionItems).values(a.items.map((i) => ({ subscriptionId: s!.id, variantId: i.variantId, qty: i.qty })));
      return s!.id;
    });
    return { id, replayed: false };
  } catch (e) {
    if ((e as { code?: string }).code !== "23505") throw e;
    const [raced] = await db.select().from(subscriptions).where(and(eq(subscriptions.userId, uid), eq(subscriptions.idempotencyKey, a.idempotencyKey))).limit(1);
    if (!raced) throw e;
    return { id: raced.id, replayed: true };
  }
}

export async function updateSubscription(
  db: Db,
  uid: string,
  id: string,
  p: { items?: { variantId: string; qty: number }[]; cadence?: Cadence; windowId?: string | null; giftMessage?: string | null },
): Promise<void> {
  await db.transaction(async (tx) => {
    const s = await lockSub(tx, id, uid);
    if (s.status === "cancelled") throw new ApiError(409, "subscription_cancelled", "This subscription is cancelled");
    if (p.windowId !== undefined) await checkWindow(tx, s.addressId, p.windowId);
    if (p.items) {
      const [addr] = await tx.select({ country: addresses.countryCode }).from(addresses).where(eq(addresses.id, s.addressId)).limit(1);
      await checkItems(tx, addr!.country, p.items);
      await tx.delete(subscriptionItems).where(eq(subscriptionItems.subscriptionId, s.id));
      await tx.insert(subscriptionItems).values(p.items.map((i) => ({ subscriptionId: s.id, variantId: i.variantId, qty: i.qty })));
    }
    const set: Partial<typeof subscriptions.$inferInsert> = { updatedAt: new Date() };
    if (p.cadence) set.cadence = p.cadence;
    if (p.windowId !== undefined) set.windowId = p.windowId;
    if (p.giftMessage !== undefined) set.giftMessage = p.giftMessage;
    await tx.update(subscriptions).set(set).where(eq(subscriptions.id, s.id));
    // A cycle that is waiting for its retry may already hold a cart built from the old basket: drop it so the next attempt rebuilds.
    const stale = await tx.select({ id: subscriptionCycles.id, cartId: subscriptionCycles.cartId }).from(subscriptionCycles).where(and(eq(subscriptionCycles.subscriptionId, s.id), eq(subscriptionCycles.status, "pending")));
    for (const c of stale) {
      if (c.cartId) await tx.update(carts).set({ status: "abandoned", updatedAt: new Date() }).where(and(eq(carts.id, c.cartId), eq(carts.status, "open")));
      await tx.update(subscriptionCycles).set({ cartId: null, updatedAt: new Date() }).where(eq(subscriptionCycles.id, c.id));
    }
  });
}

/** Skips the delivery on nextDate: a 'skipped' cycle row takes its place (and blocks the job), then next_date moves on. */
export async function skipNext(db: Db, uid: string, id: string, key: string): Promise<{ replayed: boolean }> {
  return db.transaction(async (tx) => {
    const s = await lockSub(tx, id, uid);
    const [prior] = await tx.select().from(subscriptionCycles).where(and(eq(subscriptionCycles.subscriptionId, s.id), eq(subscriptionCycles.skipKey, key))).limit(1);
    if (prior) return { replayed: true };
    if (s.status !== "active") throw new ApiError(409, "subscription_not_active", `Subscription is ${s.status}`);
    const ins = await tx.insert(subscriptionCycles).values({ subscriptionId: s.id, cycleDate: s.nextDate, status: "skipped", skipKey: key }).onConflictDoNothing().returning({ id: subscriptionCycles.id });
    if (!ins.length) throw new ApiError(409, "cycle_in_progress", "The next delivery is already being processed and can no longer be skipped");
    const nxt = await settle(tx, s, nextDateFor(s.cadence as Cadence, s.nextDate));
    await tx.update(subscriptions).set({ nextDate: nxt.date, windowId: nxt.windowId, updatedAt: new Date() }).where(eq(subscriptions.id, s.id));
    return { replayed: false };
  });
}

/** Buyer pause (uid given) or ops pause. An ops pause also takes over a buyer pause, so the buyer cannot undo it. */
export async function pauseSubscription(db: Db, id: string, uid?: string, reason?: string): Promise<Sub> {
  return db.transaction(async (tx) => {
    const s = await lockSub(tx, id, uid);
    if (s.status === "cancelled") throw new ApiError(409, "subscription_cancelled", "This subscription is cancelled");
    if (s.status === "paused" && (uid !== undefined || (s.pausedBy !== "buyer" && s.pausedBy !== null))) return s;
    const [u] = await tx
      .update(subscriptions)
      .set({ status: "paused", pausedAt: s.pausedAt ?? new Date(), pausedBy: uid ? "buyer" : "ops", pauseReason: uid ? null : (reason ?? null), updatedAt: new Date() })
      .where(eq(subscriptions.id, s.id))
      .returning();
    return u!;
  });
}

async function resumeLocked(tx: DbExec, s: Sub, today: string): Promise<void> {
  // Deliveries missed while paused are not back-filled: roll forward to the first date after today.
  let next = s.nextDate;
  const earliest = addDays(today, 1);
  while (next < earliest) next = nextDateFor(s.cadence as Cadence, next);
  const nxt = await settle(tx, s, next);
  await tx.update(subscriptions).set({ status: "active", nextDate: nxt.date, windowId: nxt.windowId, pausedAt: null, pausedBy: null, pauseReason: null, updatedAt: new Date() }).where(eq(subscriptions.id, s.id));
}

/** Buyer resume: their own pause and automatic (failure) pauses; an ops pause stays with ops. */
export async function resumeSubscription(db: Db, uid: string, id: string, today = ymd(new Date())): Promise<void> {
  await db.transaction(async (tx) => {
    const s = await lockSub(tx, id, uid);
    if (s.status === "active") return;
    if (s.status === "cancelled") throw new ApiError(409, "subscription_cancelled", "This subscription is cancelled");
    if (s.pausedBy === "ops") throw new ApiError(409, "paused_by_ops", "This subscription was paused by our team. Please contact support to resume it.");
    await assertPoliciesAccepted(tx, uid);
    await resumeLocked(tx, s, today);
  });
}

/** Ops resume: any pause, including the buyer-blocking ops pause. */
export async function opsResumeSubscription(db: Db, id: string, today = ymd(new Date())): Promise<void> {
  await db.transaction(async (tx) => {
    const s = await lockSub(tx, id);
    if (s.status === "active") return;
    if (s.status === "cancelled") throw new ApiError(409, "subscription_cancelled", "This subscription is cancelled");
    await resumeLocked(tx, s, today);
  });
}

export async function cancelSubscription(db: Db, uid: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const s = await lockSub(tx, id, uid);
    if (s.status === "cancelled") return;
    await tx.update(subscriptions).set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() }).where(eq(subscriptions.id, s.id));
  });
}

// ---- the cycle job -----------------------------------------------------------------------------------------------
export type CycleOutcome = "ordered" | "blocked" | "failed" | "busy" | "stale" | "retry" | "closed";

/** Claims the cycle under the subscription row lock. Returns the claimed cycle, or the reason it was not claimed. */
async function claim(db: Db, subId: string, cycleDate: string): Promise<{ sub: Sub; cycle: Cycle } | CycleOutcome> {
  return db.transaction(async (tx) => {
    const s = await lockSub(tx, subId);
    if (s.status !== "active" || s.nextDate !== cycleDate) return "stale" as const;
    const ins = await tx.insert(subscriptionCycles).values({ subscriptionId: s.id, cycleDate, status: "processing", claimedAt: new Date(), attempts: 1 }).onConflictDoNothing().returning();
    if (ins.length) return { sub: s, cycle: ins[0]! };
    const [c] = await tx.select().from(subscriptionCycles).where(and(eq(subscriptionCycles.subscriptionId, s.id), eq(subscriptionCycles.cycleDate, cycleDate))).limit(1);
    if (!c) return "busy" as const;
    if (c.status === "ordered" || c.status === "skipped" || c.status === "failed" || c.status === "blocked") {
      // Done earlier but next_date was not advanced (crash between the two): finish the advance only.
      await advance(tx, s, cycleDate);
      return "closed" as const;
    }
    const stale = c.status === "processing" && (!c.claimedAt || c.claimedAt.getTime() < Date.now() - CLAIM_STALE_MS);
    if (c.status === "processing" && !stale) return "busy" as const;
    const [re] = await tx.update(subscriptionCycles).set({ status: "processing", claimedAt: new Date(), attempts: sql`${subscriptionCycles.attempts} + 1`, updatedAt: new Date() }).where(eq(subscriptionCycles.id, c.id)).returning();
    return { sub: s, cycle: re! };
  });
}

async function advance(db: DbExec, sub: Sub, cycleDate: string) {
  // Next date on the cadence, rolled forward to a day (and window) the area still delivers.
  const nxt = await settle(db, sub, nextDateFor(sub.cadence as Cadence, cycleDate));
  await db.update(subscriptions).set({ nextDate: nxt.date, windowId: nxt.windowId, updatedAt: new Date() }).where(and(eq(subscriptions.id, sub.id), eq(subscriptions.nextDate, cycleDate)));
}

/** A dedicated cart (not the buyer's open cart) holding exactly this cycle's items. */
async function cycleCart(db: Db, sub: Sub, cycle: Cycle): Promise<string> {
  if (cycle.cartId) {
    const [c] = await db.select({ id: carts.id, status: carts.status }).from(carts).where(eq(carts.id, cycle.cartId)).limit(1);
    if (c?.status === "open") return c.id;
  }
  return db.transaction(async (tx) => {
    const items = await tx.select().from(subscriptionItems).where(eq(subscriptionItems.subscriptionId, sub.id));
    // Charged in the currency of the delivery country.
    const [addr] = await tx.select({ cc: addresses.countryCode }).from(addresses).where(eq(addresses.id, sub.addressId)).limit(1);
    const [cart] = await tx.insert(carts).values({ userId: null, anonTokenHash: `sub-cycle:${cycle.id}:${cycle.attempts}`, currency: currencyForCountry(addr?.cc ?? null) }).returning();
    const [d] = await tx
      .insert(cartDeliveries)
      .values({ cartId: cart!.id, recipientId: sub.recipientId, addressId: sub.addressId, deliveryDate: cycle.cycleDate, windowId: sub.windowId, giftMessage: sub.giftMessage, substitutionRule: sub.substitutionRule })
      .returning();
    await tx.insert(cartItems).values(items.map((i) => ({ cartDeliveryId: d!.id, variantId: i.variantId, qty: i.qty })));
    await tx.update(subscriptionCycles).set({ cartId: cart!.id, updatedAt: new Date() }).where(eq(subscriptionCycles.id, cycle.id));
    return cart!.id;
  });
}

/**
 * Closes the cycle this worker claimed. Only the current claim holder may close it (status 'processing' and the same
 * claimed_at): a worker whose claim went stale and was taken over closes nothing. Returns false in that case.
 */
async function closeCycle(db: Db, sub: Sub, cycle: Cycle, set: Partial<typeof subscriptionCycles.$inferInsert>, abandonCart: boolean, after?: (tx: Tx) => Promise<void>): Promise<boolean> {
  return db.transaction(async (tx) => {
    const mine = and(eq(subscriptionCycles.id, cycle.id), eq(subscriptionCycles.status, "processing"), cycle.claimedAt ? eq(subscriptionCycles.claimedAt, cycle.claimedAt) : isNull(subscriptionCycles.claimedAt));
    const upd = await tx.update(subscriptionCycles).set({ ...set, claimedAt: null, updatedAt: new Date() }).where(mine).returning({ id: subscriptionCycles.id });
    if (!upd.length) return false;
    if (abandonCart && cycle.cartId) await tx.update(carts).set({ status: "abandoned", updatedAt: new Date() }).where(and(eq(carts.id, cycle.cartId), eq(carts.status, "open")));
    await advance(tx, sub, cycle.cycleDate);
    if (after) await after(tx);
    if (set.status === "failed") await autoPauseOnFailures(tx, sub);
    return true;
  });
}

/** After MAX_FAILED_CYCLES failed cycles in a row the subscription pauses itself, so it stops hammering and ops/buyer can look. */
async function autoPauseOnFailures(tx: Tx, sub: Sub) {
  const last = await tx.select({ status: subscriptionCycles.status }).from(subscriptionCycles).where(eq(subscriptionCycles.subscriptionId, sub.id)).orderBy(desc(subscriptionCycles.cycleDate)).limit(MAX_FAILED_CYCLES);
  if (last.length < MAX_FAILED_CYCLES || !last.every((c) => c.status === "failed")) return;
  const [p] = await tx
    .update(subscriptions)
    .set({ status: "paused", pausedAt: new Date(), pausedBy: "system", pauseReason: "failures", updatedAt: new Date() })
    .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.status, "active")))
    .returning({ id: subscriptions.id });
  if (p) await recordAudit(tx, { actor: null, system: true, action: "subscription.auto_pause", entityType: "subscription", entityId: sub.id, after: { pausedBy: "system", reason: "failures", failedCycles: MAX_FAILED_CYCLES } });
}

/** The buyer has not accepted the current policies, so the cycle cannot be ordered: pause now (no retry storm) and email a link to accept. They resume once accepted. */
async function pauseForPolicies(tx: Tx, sub: Sub) {
  const [p] = await tx
    .update(subscriptions)
    .set({ status: "paused", pausedAt: new Date(), pausedBy: "system", pauseReason: "policies_required", updatedAt: new Date() })
    .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.status, "active")))
    .returning({ id: subscriptions.id });
  if (!p) return;
  await recordAudit(tx, { actor: null, system: true, action: "subscription.auto_pause", entityType: "subscription", entityId: sub.id, after: { pausedBy: "system", reason: "policies_required" } });
  const [u] = await tx.select({ email: users.email, name: users.name, locale: users.locale }).from(users).where(eq(users.id, sub.userId)).limit(1);
  if (!u) return;
  await enqueueNotification(tx, {
    type: "subscription_policies_required",
    to: u.email,
    locale: (["en", "sv", "fa", "tr"].includes(u.locale) ? u.locale : "en") as EmailLocale,
    data: { name: u.name ?? u.email.split("@")[0]!, acceptUrl: `${shopBase()}/account/subscriptions` },
    dedupeKey: `sub-policies-required:${sub.id}:${new Date().toISOString().slice(0, 10)}`,
  });
}

const shopBase = () => (process.env.SHOP_BASE_URL ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:3100").replace(/\/$/, "");

/** Tells the buyer an order is waiting for payment, with a link to pay it. Same transaction as closing the cycle. */
async function notifyAwaitingPayment(tx: Tx, sub: Sub, cycle: Cycle, orderId: string) {
  const [o] = await tx.select({ ref: orders.ref, total: orders.totalMinor, hold: orders.complianceHold }).from(orders).where(eq(orders.id, orderId)).limit(1);
  const t = await orderMailTarget(tx, orderId);
  if (!o || !t) return;
  // A held order cannot be paid yet: no pay link until compliance releases it.
  if (o.hold) return;
  const total = `$${(Number(o.total ?? 0n) / 100).toFixed(2)}`;
  await enqueueNotification(tx, {
    type: "payment_failed",
    to: t.to,
    locale: t.locale,
    data: { name: t.name, orderRef: o.ref, total, retryUrl: `${shopBase()}/checkout/pay?order=${orderId}` },
    dedupeKey: `sub-awaiting-payment:${cycle.id}`,
  });
}

/** A compliance hold was lifted: if the order came from a subscription cycle and still awaits payment, send the pay link that was withheld. */
export async function notifyHeldOrderReleased(tx: DbExec, orderId: string): Promise<void> {
  const [o] = await tx.select({ state: orders.state }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o || (o.state !== "awaiting_payment" && o.state !== "draft")) return;
  const [c] = await tx.select().from(subscriptionCycles).where(and(eq(subscriptionCycles.orderId, orderId), eq(subscriptionCycles.paymentState, "awaiting_payment"))).limit(1);
  if (!c) return;
  const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, c.subscriptionId)).limit(1);
  if (sub) await notifyAwaitingPayment(tx as Tx, sub, c, orderId);
}

/** Closes the cycle as ordered with the order that exists, queueing the pay-link email when it is not paid. */
async function closeOrdered(db: Db, sub: Sub, cycle: Cycle, orderId: string, paymentState: "captured" | "awaiting_payment"): Promise<CycleOutcome> {
  const done = await closeCycle(db, sub, cycle, { status: "ordered", orderId, paymentState, errorCode: null, errorMessage: null }, false, paymentState === "awaiting_payment" ? (tx) => notifyAwaitingPayment(tx, sub, cycle, orderId) : undefined);
  return done ? "ordered" : "stale";
}

async function processClaimed(db: Db, rails: Rails, sub: Sub, cycle0: Cycle, log?: Logger): Promise<CycleOutcome> {
  let cycle = cycle0;
  const key = `sub-cycle:${cycle.id}`;
  try {
    const [prior] = await db.select().from(orders).where(and(eq(orders.userId, sub.userId), eq(orders.idempotencyKey, key))).limit(1);
    let quoteId = prior?.quoteId ?? null;
    if (!quoteId) {
      const cartId = await cycleCart(db, sub, cycle);
      cycle = { ...cycle, cartId };
      // The normal checkout path: re-validates the address, kill switch, service area, delivery day and window, and prices the basket.
      quoteId = (await createQuote(db, sub.userId, cartId)).quoteId;
    }
    // Replays (same key) return the existing order, so a re-claimed cycle never orders twice. actor null = the system.
    const out = await createOrder(db, rails, { uid: sub.userId, actor: null, quoteId, idempotencyKey: key });
    const order = { id: out.order.id };
    let paymentState: "captured" | "awaiting_payment" = "awaiting_payment";
    if (out.payment.rail === "fake" && (await fakeAllowedForUser(db, rails, sub.userId))) {
      try {
        const cap = await capturePayment(db, rails, { intentId: out.payment.intentId });
        if (cap.payment) paymentState = "captured";
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        log?.warn({ subscriptionId: sub.id, orderId: order.id, code: e.code }, "subscription payment not captured");
      }
    }
    // PayPal saved payment methods are out of scope: with no saved method the order waits for the buyer (who is emailed a pay link).
    return await closeOrdered(db, sub, cycle, order.id, paymentState);
  } catch (e) {
    // Whatever went wrong, if this cycle's order already exists the cycle is ordered: never fail or retry a cycle into a second order.
    const [existing] = await db.select({ id: orders.id, state: orders.state }).from(orders).where(and(eq(orders.userId, sub.userId), eq(orders.idempotencyKey, key))).limit(1);
    if (existing) {
      log?.warn({ subscriptionId: sub.id, orderId: existing.id, err: e instanceof Error ? e.message : String(e) }, "subscription cycle recovered with its existing order");
      return closeOrdered(db, sub, cycle, existing.id, existing.state === "awaiting_payment" || existing.state === "draft" ? "awaiting_payment" : "captured");
    }
    if (e instanceof ApiError && (e.code === "policies_required" || e.code === "attestation_required")) {
      log?.warn({ subscriptionId: sub.id, cycleDate: cycle.cycleDate, code: e.code }, "subscription paused: policies not accepted");
      const done = await closeCycle(db, sub, cycle, { status: "failed", errorCode: e.code, errorMessage: e.message.slice(0, 300) }, true, (tx) => pauseForPolicies(tx, sub));
      return done ? "failed" : "stale";
    }
    if (e instanceof ApiError && e.status < 500) {
      const blocked = e.code === "country_disabled";
      log?.warn({ subscriptionId: sub.id, cycleDate: cycle.cycleDate, code: e.code }, blocked ? "subscription cycle blocked" : "subscription cycle failed");
      const done = await closeCycle(db, sub, cycle, { status: blocked ? "blocked" : "failed", errorCode: e.code, errorMessage: e.message.slice(0, 300) }, true);
      return !done ? "stale" : blocked ? "blocked" : "failed";
    }
    // Transient: release the claim for the next run, give up after a few attempts.
    const msg = e instanceof Error ? e.message.slice(0, 300) : "unknown error";
    if (cycle.attempts >= MAX_CYCLE_ATTEMPTS) {
      const done = await closeCycle(db, sub, cycle, { status: "failed", errorCode: "attempts_exhausted", errorMessage: msg }, true);
      return done ? "failed" : "stale";
    }
    const rel = await db
      .update(subscriptionCycles)
      .set({ status: "pending", claimedAt: null, errorCode: "transient", errorMessage: msg, updatedAt: new Date() })
      .where(and(eq(subscriptionCycles.id, cycle.id), eq(subscriptionCycles.status, "processing"), cycle.claimedAt ? eq(subscriptionCycles.claimedAt, cycle.claimedAt) : isNull(subscriptionCycles.claimedAt)))
      .returning({ id: subscriptionCycles.id });
    if (!rel.length) return "stale";
    log?.warn({ subscriptionId: sub.id, err: msg }, "subscription cycle will retry");
    return "retry";
  }
}

/** Processes one subscription's next cycle. Safe to run concurrently and to retry: the unique (subscription_id, cycle_date) decides. */
export async function processCycle(db: Db, rails: Rails, subId: string, cycleDate: string, log?: Logger): Promise<CycleOutcome> {
  const c = await claim(db, subId, cycleDate);
  if (typeof c === "string") return c;
  return processClaimed(db, rails, c.sub, c.cycle, log);
}

/** Orders every active subscription whose next delivery is within the lead window. One cycle per subscription per run. */
export async function runDueCycles(db: Db, rails: Rails, opts: { today?: string; log?: Logger; subscriptionIds?: string[] } = {}): Promise<Record<CycleOutcome, number>> {
  const today = opts.today ?? ymd(new Date());
  const horizon = addDays(today, SUBSCRIPTION_LEAD_DAYS);
  const due = await db
    .select({ id: subscriptions.id, nextDate: subscriptions.nextDate })
    .from(subscriptions)
    .where(and(eq(subscriptions.status, "active"), lte(subscriptions.nextDate, horizon), opts.subscriptionIds ? inArray(subscriptions.id, opts.subscriptionIds) : undefined))
    .orderBy(asc(subscriptions.nextDate))
    .limit(500);
  const out: Record<CycleOutcome, number> = { ordered: 0, blocked: 0, failed: 0, busy: 0, stale: 0, retry: 0, closed: 0 };
  for (const s of due) {
    try {
      out[await processCycle(db, rails, s.id, s.nextDate, opts.log)] += 1;
    } catch (e) {
      opts.log?.warn({ subscriptionId: s.id, err: e instanceof Error ? e.message : String(e) }, "subscription cycle crashed");
    }
  }
  return out;
}
