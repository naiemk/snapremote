import {
  cancelOrderRoute,
  captureOrderPaymentRoute,
  createOrderRoute,
  createTrackingLinkRoute,
  getDeliveryPricingRoute,
  getOpsOrderRoute,
  getOrderRoute,
  getTrackingRoute,
  listOpsOrdersRoute,
  listOrdersRoute,
  opsCancelOrderRoute,
  payOrderRoute,
  quoteCheckoutRoute,
  setDeliveryPricingRoute,
  type TRACKING_STATUSES,
} from "@snapremote/schemas";
import { countries, deliveries, orderEvents, orders, settings, type Db } from "@snapremote/db";
import { and, desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { recordAudit } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { DEFAULT_DELIVERY_PRICING, DELIVERY_PRICING_KEY, loadPricingMap, pricingFor, type DeliveryPricing } from "../orders/pricing.js";
import { cancelOrder, createOrder, createQuote, hashTrackingToken, latestIntent, newTrackingToken, orderDto, orderSummary, ownOrder, payOrder, refundedTotal } from "../orders/service.js";
import { capturePayment } from "../payments/service.js";
import { getRails } from "../payments/rails.js";
import type { RailName } from "../payments/rail.js";
import { implement, type RouteImpl } from "../registry.js";
import { num } from "./payments.js";

function railOf(r: string | undefined): RailName | undefined {
  if (r === undefined || r === "fake" || r === "paypal") return r;
  throw new ApiError(409, "rail_unavailable", `Payment method ${r} is not available yet`);
}

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts can place orders");
  return p.id;
}

export async function rotateTrackingToken(db: Parameters<typeof recordAudit>[0], deliveryId: string, _actor: Principal | null) {
  const token = newTrackingToken();
  const [d] = await db.update(deliveries).set({ trackingTokenHash: hashTrackingToken(token), updatedAt: new Date() }).where(eq(deliveries.id, deliveryId)).returning({ id: deliveries.id });
  if (!d) throw new ApiError(404, "not_found", "Delivery not found");
  return { token, path: `/track/${token}` };
}

type TrackingStatus = (typeof TRACKING_STATUSES)[number];
const trackingStatus = (state: string): TrackingStatus => {
  if (state === "delivered") return "delivered";
  if (state === "cancelled") return "cancelled";
  if (state === "out_for_delivery") return "on_the_way";
  if (state === "vendor_failed" || state === "failed_attempt" || state === "rescheduled") return "delayed";
  return "preparing";
};

async function ordersOf(db: Db | Parameters<typeof orderDto>[0], conds: ReturnType<typeof eq>[], limit: number, offset: number) {
  const rows = await (db as Db).select().from(orders).where(conds.length ? and(...conds) : undefined).orderBy(desc(orders.createdAt)).limit(limit).offset(offset);
  return rows.map(orderSummary);
}

export const orderRoutes: RouteImpl[] = [
  implement(quoteCheckoutRoute, {
    tags: ["checkout"],
    handler: async ({ db, principal }) => createQuote(db, userId(principal)),
    audit: { action: "checkout.quote", entityType: "checkout_quote", entityId: (_i, o) => o.quoteId },
  }),

  implement(createOrderRoute, {
    tags: ["orders"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      return createOrder(db as unknown as Db, getRails(), { uid, actor: principal!, quoteId: input.quoteId, idempotencyKey: input.idempotencyKey, rail: railOf(input.rail) });
    },
    // createOrder writes its own `order.create` audit row in the creating transaction.
    audit: { manual: true, action: "order.create", entityType: "order", entityId: (_i, o) => o.order.id },
  }),

  implement(captureOrderPaymentRoute, {
    tags: ["orders"],
    handler: async ({ db, principal, input }) => {
      const o = await ownOrder(db, userId(principal), input.id);
      const intent = await latestIntent(db, o.id);
      if (!intent) throw new ApiError(409, "no_payment", "This order has no payment to capture");
      const out = await capturePayment(db as unknown as Db, getRails(), { intentId: intent.id });
      await recordAudit(db, { actor: principal, action: "order.capture", entityType: "order", entityId: o.id, after: { pending: out.pending, replayed: out.replayed } });
      return { order: await orderDto(db, o.id), pending: out.pending };
    },
    audit: { manual: true, action: "order.capture", entityType: "order", entityId: (i) => i.id },
  }),

  implement(payOrderRoute, {
    tags: ["orders"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const payment = await payOrder(db as unknown as Db, getRails(), uid, input.id);
      // The fake rail has no provider page: its "approval" is the shop's own return flow, which captures.
      if (payment.rail === "fake") payment.approvalUrl = `${(process.env.SHOP_BASE_URL ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:3100").replace(/\/$/, "")}/checkout/return?order=${input.id}`;
      await recordAudit(db, { actor: principal, action: "order.pay_start", entityType: "order", entityId: input.id, after: { intentId: payment.intentId, rail: payment.rail } });
      return { order: await orderDto(db, input.id), payment };
    },
    audit: { manual: true, action: "order.pay_start", entityType: "order", entityId: (i) => i.id },
  }),

  implement(listOrdersRoute, {
    tags: ["orders"],
    handler: async ({ db, principal, input }) => ({ orders: await ordersOf(db as unknown as Db, [eq(orders.userId, userId(principal))], input.limit, input.offset) }),
  }),

  implement(getOrderRoute, {
    tags: ["orders"],
    handler: async ({ db, principal, input }) => orderDto(db, (await ownOrder(db, userId(principal), input.id)).id),
  }),

  implement(cancelOrderRoute, {
    tags: ["orders"],
    handler: async ({ db, principal, input }) => {
      const o = await ownOrder(db, userId(principal), input.id);
      const out = await cancelOrder(db as unknown as Db, getRails(), { orderId: o.id, actor: principal!, reason: input.reason, buyer: true });
      await recordAudit(db, { actor: principal, action: "order.cancel", entityType: "order", entityId: o.id, after: { reason: input.reason, refundedMinor: out.refundedMinor.toString() } });
      return { order: await orderDto(db, o.id), refundedMinor: num(out.refundedMinor) };
    },
    audit: { manual: true, action: "order.cancel", entityType: "order", entityId: (i) => i.id },
  }),

  implement(createTrackingLinkRoute, {
    tags: ["orders"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const [d] = await (db as unknown as Db).select({ id: deliveries.id }).from(deliveries).innerJoin(orders, eq(orders.id, deliveries.orderId)).where(and(eq(deliveries.id, input.id), eq(orders.userId, uid))).limit(1);
      if (!d) throw new ApiError(404, "not_found", "Delivery not found");
      return rotateTrackingToken(db, d.id, principal);
    },
    // The row is written (and audited) by rotateTrackingToken; the audit spec only registers the route as a mutation.
    audit: { action: "delivery.tracking_link", entityType: "delivery", entityId: (i) => i.id, after: () => ({ issued: true }) },
  }),

  // ---- ops view of orders ---------------------------------------------------------------------------------
  implement(listOpsOrdersRoute, {
    tags: ["ops"],
    handler: async ({ db, input }) => {
      const conds = [];
      if (input.state) conds.push(eq(orders.state, input.state));
      if (input.userId) conds.push(eq(orders.userId, input.userId));
      return { orders: await ordersOf(db as unknown as Db, conds, input.limit, input.offset) };
    },
  }),
  implement(getOpsOrderRoute, { tags: ["ops"], handler: async ({ db, input }) => orderDto(db, input.id) }),
  implement(opsCancelOrderRoute, {
    tags: ["ops"],
    handler: async ({ db, principal, input }) => {
      const out = await cancelOrder(db as unknown as Db, getRails(), { orderId: input.id, actor: principal!, reason: input.reason, buyer: false });
      await recordAudit(db, { actor: principal, action: "order.ops_cancel", entityType: "order", entityId: input.id, after: { reason: input.reason, refundedMinor: out.refundedMinor.toString(), refundedTotalMinor: (await refundedTotal(db, input.id)).toString() } });
      return { order: await orderDto(db, input.id), refundedMinor: num(out.refundedMinor) };
    },
    audit: { manual: true, action: "order.ops_cancel", entityType: "order", entityId: (i) => i.id },
  }),

  // ---- admin: delivery pricing ----------------------------------------------------------------------------
  implement(getDeliveryPricingRoute, {
    tags: ["admin"],
    handler: async ({ db }) => {
      const map = await loadPricingMap(db);
      const rows = await db.select({ code: countries.code }).from(countries).orderBy(countries.code);
      return {
        pricing: rows.map((c) => {
          const p = pricingFor(map, c.code);
          return { countryCode: c.code as z.infer<typeof getDeliveryPricingRoute.output>["pricing"][number]["countryCode"], feeMinor: p.pricing.feeMinor, freeAboveMinor: p.pricing.freeAboveMinor, isDefault: p.isDefault };
        }),
      };
    },
  }),
  implement(setDeliveryPricingRoute, {
    tags: ["admin"],
    handler: async ({ db, input }) => {
      // Read-modify-write of one JSON row: lock it so concurrent edits for different countries do not lose each other.
      await (db as unknown as Db).transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${DELIVERY_PRICING_KEY}))`);
        const map = await loadPricingMap(tx, { lock: true });
        const next: Record<string, DeliveryPricing> = { default: DEFAULT_DELIVERY_PRICING, ...map, [input.countryCode]: { feeMinor: input.feeMinor, freeAboveMinor: input.freeAboveMinor } };
        await tx
          .insert(settings)
          .values({ key: DELIVERY_PRICING_KEY, value: next })
          .onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
      });
      return { countryCode: input.countryCode, feeMinor: input.feeMinor, freeAboveMinor: input.freeAboveMinor, isDefault: false };
    },
    audit: { action: "delivery_pricing.set", entityType: "delivery_pricing", entityId: (i) => i.countryCode },
  }),

  // ---- public tracking: first name and status only ---------------------------------------------------------
  implement(getTrackingRoute, {
    tags: ["tracking"],
    handler: async ({ db, input }) => {
      const [d] = await (db as unknown as Db).select().from(deliveries).where(eq(deliveries.trackingTokenHash, hashTrackingToken(input.token))).limit(1);
      if (!d) throw new ApiError(404, "not_found", "Tracking link not found");
      const snap = d.addressSnapshot as { recipient?: { name?: string } };
      let deliveredAt: string | null = null;
      if (d.state === "delivered") {
        const [e] = await (db as unknown as Db)
          .select({ at: orderEvents.createdAt })
          .from(orderEvents)
          .where(and(eq(orderEvents.deliveryId, d.id), eq(orderEvents.toState, "delivered")))
          .orderBy(desc(orderEvents.id))
          .limit(1);
        deliveredAt = e?.at.toISOString() ?? null;
      }
      return { recipientFirstName: (snap.recipient?.name ?? "").trim().split(/\s+/)[0] ?? "", status: trackingStatus(d.state), deliveryDate: d.deliveryDate, deliveredAt };
    },
  }),
];
