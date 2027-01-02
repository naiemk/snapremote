import {
  advanceDeliveryRoute,
  attachPodRoute,
  claimDeliveryRoute,
  issueTrackingTokenRoute,
  listFulfillmentQueueRoute,
  recordSubstitutionRoute,
  releaseDeliveryRoute,
} from "@snapremote/schemas";
import { deliveries, fulfillmentClaims, fulfillmentTasks, media, orderItems, orders, proofsOfDelivery, substitutions, type Db } from "@snapremote/db";
import { and, asc, desc, eq, isNotNull, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { priceVariants } from "../orders/pricing.js";
import { advanceDelivery, orderDto } from "../orders/service.js";
import { getRails } from "../payments/rails.js";
import { refundAcrossPayments } from "../payments/service.js";
import { implement, type RouteImpl } from "../registry.js";
import { num } from "./payments.js";
import { rotateTrackingToken } from "./orders.js";

/** Integer division rounding half to even (non-negative operands). */
function divHalfEven(n: bigint, d: bigint): bigint {
  const q = n / d;
  const r2 = (n % d) * 2n;
  return r2 > d || (r2 === d && q % 2n === 1n) ? q + 1n : q;
}

function staffId(p: Principal | null): string {
  if (!p || p.type !== "staff") throw new ApiError(403, "forbidden", "Only staff accounts can claim fulfilment work");
  return p.id;
}

async function getDelivery(db: DbExec, id: string) {
  const [d] = await db.select().from(deliveries).where(eq(deliveries.id, id)).limit(1);
  if (!d) throw new ApiError(404, "not_found", "Delivery not found");
  return d;
}

async function deliveryView(db: DbExec, deliveryId: string) {
  const o = await db.select({ orderId: deliveries.orderId }).from(deliveries).where(eq(deliveries.id, deliveryId)).limit(1);
  const dto = await orderDto(db, o[0]!.orderId);
  return dto.deliveries.find((d) => d.id === deliveryId)!;
}

/** A claimed delivery is advanced only by the operator who claimed it (or an admin). Cancelling stays open to ops. */
export async function assertClaimHolder(db: DbExec, deliveryId: string, p: Principal | null): Promise<void> {
  const [active] = await db
    .select({ userId: fulfillmentClaims.userId })
    .from(fulfillmentClaims)
    .innerJoin(fulfillmentTasks, eq(fulfillmentTasks.id, fulfillmentClaims.taskId))
    .where(and(eq(fulfillmentTasks.deliveryId, deliveryId), isNull(fulfillmentClaims.releasedAt)))
    .limit(1);
  if (active && active.userId !== p?.id && !p?.roles.includes("admin")) throw new ApiError(403, "forbidden", "This delivery is claimed by another operator");
}

/** One queue row: delivery + its latest task + active claim. */
async function queueRows(db: DbExec, where: SQL[], limit: number, offset: number) {
  const rows = await db
    .select({
      deliveryId: deliveries.id,
      deliveryRef: deliveries.ref,
      orderId: deliveries.orderId,
      orderRef: orders.ref,
      state: deliveries.state,
      taskId: fulfillmentTasks.id,
      taskState: fulfillmentTasks.state,
      claimedBy: fulfillmentClaims.userId,
      countryCode: deliveries.countryCode,
      serviceAreaId: deliveries.serviceAreaId,
      deliveryDate: deliveries.deliveryDate,
      asap: deliveries.asap,
      deadlineAt: fulfillmentTasks.deadlineAt,
      itemCount: sql<number>`(select count(*) from order_items oi where oi.delivery_id = ${deliveries.id})::int`,
    })
    .from(deliveries)
    .innerJoin(orders, eq(orders.id, deliveries.orderId))
    .leftJoin(
      fulfillmentTasks,
      and(eq(fulfillmentTasks.deliveryId, deliveries.id), sql`${fulfillmentTasks.attempt} = (select max(attempt) from fulfillment_tasks ft where ft.delivery_id = ${deliveries.id})`),
    )
    .leftJoin(fulfillmentClaims, and(eq(fulfillmentClaims.taskId, fulfillmentTasks.id), isNull(fulfillmentClaims.releasedAt)))
    .where(and(...where))
    .orderBy(asc(fulfillmentTasks.deadlineAt), asc(deliveries.ref))
    .limit(limit)
    .offset(offset);
  return rows.map((r) => ({ ...r, deadlineAt: r.deadlineAt?.toISOString() ?? null }));
}

async function oneQueueRow(db: DbExec, deliveryId: string) {
  const [r] = await queueRows(db, [eq(deliveries.id, deliveryId)], 1, 0);
  return r!;
}

export const fulfillmentRoutes: RouteImpl[] = [
  implement(listFulfillmentQueueRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, input }) => {
      const where: SQL[] = [notInArray(deliveries.state, ["scheduled", "delivered", "cancelled"])];
      if (input.taskState) where.push(eq(fulfillmentTasks.state, input.taskState));
      if (input.countryCode) where.push(eq(deliveries.countryCode, input.countryCode));
      if (input.serviceAreaId) where.push(eq(deliveries.serviceAreaId, input.serviceAreaId));
      return { queue: await queueRows(db, where, input.limit, input.offset) };
    },
  }),

  implement(claimDeliveryRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      const uid = staffId(principal);
      try {
        await (db as unknown as Db).transaction(async (tx) => {
          const d = await getDelivery(tx, input.id);
          if (d.state !== "to_place") throw new ApiError(409, "not_claimable", `Delivery is ${d.state}`);
          const [task] = await tx.select().from(fulfillmentTasks).where(eq(fulfillmentTasks.deliveryId, d.id)).orderBy(desc(fulfillmentTasks.attempt)).limit(1).for("update");
          if (!task) throw new ApiError(409, "not_claimable", "Delivery has no fulfilment task");
          const [active] = await tx.select().from(fulfillmentClaims).where(and(eq(fulfillmentClaims.taskId, task.id), isNull(fulfillmentClaims.releasedAt))).limit(1);
          if (active) {
            if (active.userId !== uid) throw new ApiError(409, "already_claimed", "Another operator has claimed this delivery");
            return;
          }
          await tx.insert(fulfillmentClaims).values({ taskId: task.id, userId: uid });
          await tx.update(fulfillmentTasks).set({ state: "claimed", updatedAt: new Date() }).where(eq(fulfillmentTasks.id, task.id));
        });
      } catch (e) {
        if ((e as { code?: string }).code === "23505") throw new ApiError(409, "already_claimed", "Another operator has claimed this delivery");
        throw e;
      }
      return oneQueueRow(db, input.id);
    },
    audit: { action: "fulfillment.claim", entityType: "delivery", entityId: (i) => i.id },
  }),

  implement(releaseDeliveryRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      const uid = staffId(principal);
      const d = await getDelivery(db, input.id);
      if (d.state !== "to_place") throw new ApiError(409, "not_releasable", `Delivery is ${d.state}`);
      const [task] = await db.select().from(fulfillmentTasks).where(eq(fulfillmentTasks.deliveryId, d.id)).orderBy(desc(fulfillmentTasks.attempt)).limit(1).for("update");
      const [active] = task ? await db.select().from(fulfillmentClaims).where(and(eq(fulfillmentClaims.taskId, task.id), isNull(fulfillmentClaims.releasedAt))).limit(1) : [];
      if (!task || !active) throw new ApiError(409, "not_claimed", "Delivery is not claimed");
      if (active.userId !== uid) throw new ApiError(403, "forbidden", "Only the operator who claimed it can release it");
      await db.update(fulfillmentClaims).set({ releasedAt: new Date() }).where(eq(fulfillmentClaims.id, active.id));
      await db.update(fulfillmentTasks).set({ state: "open", updatedAt: new Date() }).where(eq(fulfillmentTasks.id, task.id));
      return oneQueueRow(db, d.id);
    },
    audit: { action: "fulfillment.release", entityType: "delivery", entityId: (i) => i.id },
  }),

  implement(advanceDeliveryRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      if (input.to !== "cancelled") await assertClaimHolder(db, input.id, principal);
      const out = await advanceDelivery(db as unknown as Db, getRails(), { deliveryId: input.id, to: input.to, actor: principal, note: input.note });
      const order = await orderDto(db, out.orderId);
      return { delivery: order.deliveries.find((d) => d.id === input.id)!, orderState: order.state, refundedMinor: num(out.refundedMinor) };
    },
    // advanceDelivery audits each transition (delivery.transition / order.transition) and the refund itself.
    audit: { manual: true, action: "delivery.advance", entityType: "delivery", entityId: (i) => i.id },
  }),

  implement(attachPodRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      const d = await getDelivery(db, input.id);
      if (d.state !== "out_for_delivery") throw new ApiError(409, "illegal_transition", "Proof of delivery can only be attached while the delivery is out for delivery");
      const [m] = await db.select({ id: media.id }).from(media).where(eq(media.id, input.photoMediaId)).limit(1);
      if (!m) throw new ApiError(404, "not_found", "Photo not found; upload it first");
      const values = { photoMediaId: m.id, recipientName: input.recipientName ?? null, signedAt: input.signedAt ? new Date(input.signedAt) : new Date(), createdBy: principal?.type === "staff" ? principal.id : null };
      await db.insert(proofsOfDelivery).values({ deliveryId: d.id, ...values }).onConflictDoUpdate({ target: proofsOfDelivery.deliveryId, set: values });
      return deliveryView(db, d.id);
    },
    audit: { action: "fulfillment.attach_pod", entityType: "delivery", entityId: (i) => i.id, after: (_o, i) => ({ photoMediaId: i.photoMediaId }) },
  }),

  implement(issueTrackingTokenRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => rotateTrackingToken(db, (await getDelivery(db, input.id)).id, principal),
    audit: { action: "delivery.tracking_token_issue", entityType: "delivery", entityId: (i) => i.id, after: () => ({ issued: true }) },
  }),

  implement(recordSubstitutionRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      const [item] = await db.select().from(orderItems).where(eq(orderItems.id, input.id)).limit(1);
      if (!item) throw new ApiError(404, "not_found", "Order item not found");
      const d = await getDelivery(db, item.deliveryId);
      if (!["to_place", "placed_with_vendor", "reconciled", "vendor_failed"].includes(d.state)) throw new ApiError(409, "illegal_transition", `Cannot substitute while the delivery is ${d.state}`);
      const rule = item.substitutionRule ?? d.substitutionRule;
      if (rule === "refund") throw new ApiError(409, "substitution_not_allowed", "The buyer chose a refund instead of a substitute for this item");
      const priced = await priceVariants(db, d.countryCode, [input.substituteVariantId]);
      const sub = priced.get(input.substituteVariantId);
      if (!sub) throw new ApiError(409, "item_unavailable", "The substitute is not purchasable in this country");
      const diff = sub.amountMinor - item.unitPriceMinor;
      const state = rule === "best_match" ? "applied" : "proposed";
      // A cheaper substitute that is applied returns the difference (per unit x qty) once: key sub:<itemId>.
      // A dearer one is absorbed (never charged without consent): recorded only, see STATUS.md.
      if (diff < 0n && state === "applied") {
        const rails = getRails();
        let gap = -diff * BigInt(item.qty);
        if (item.packageVersionId && d.discountMinor > 0n) {
          // A package line was paid at the package price, not retail: scale the retail gap by price/retail (half-even).
          const [r] = await db.select({ s: sql<string>`coalesce(sum(${orderItems.lineTotalMinor}), 0)::text` }).from(orderItems).where(and(eq(orderItems.deliveryId, item.deliveryId), isNotNull(orderItems.packageVersionId)));
          const retail = BigInt(r!.s);
          if (retail > 0n) gap = divHalfEven(gap * (retail - d.discountMinor > 0n ? retail - d.discountMinor : 0n), retail);
        }
        await refundAcrossPayments(db as unknown as Db, rails, { orderId: item.orderId, amountMinor: gap, keyBase: `sub:${item.id}`, reason: "Substitute item is cheaper", deliveryId: item.deliveryId, actor: principal });
      }
      const values = { orderItemId: item.id, substituteVariantId: sub.variantId, rule, state, originalPriceMinor: item.unitPriceMinor, substitutePriceMinor: sub.amountMinor, diffMinor: diff, currency: item.currency } as const;
      const [prior] = await db.select({ id: substitutions.id }).from(substitutions).where(eq(substitutions.orderItemId, item.id)).orderBy(asc(substitutions.createdAt)).limit(1);
      const [row] = prior ? await db.update(substitutions).set(values).where(eq(substitutions.id, prior.id)).returning() : await db.insert(substitutions).values(values).returning();
      return {
        id: row!.id,
        orderItemId: row!.orderItemId,
        substituteVariantId: row!.substituteVariantId,
        state: row!.state,
        rule: row!.rule,
        originalPriceMinor: num(row!.originalPriceMinor),
        substitutePriceMinor: num(row!.substitutePriceMinor),
        diffMinor: num(row!.diffMinor),
      };
    },
    audit: { action: "fulfillment.substitution", entityType: "order_item", entityId: (i) => i.id },
  }),
];

