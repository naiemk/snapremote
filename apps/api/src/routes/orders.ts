import { currencyForCountry } from "@snapremote/money";
import {
  addOrderNoteRoute,
  cancelOrderRoute,
  captureOrderPaymentRoute,
  createOrderRoute,
  createTrackingLinkRoute,
  getDeliveryPricingRoute,
  getOrderExpirySettingsRoute,
  runOrderExpirySweepRoute,
  updateOrderExpirySettingsRoute,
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
import { careIssues, countries, deliveries, orderEvents, orderNotes, orders, settings, users, type Db } from "@snapremote/db";
import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { recordAudit } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { DEFAULT_DELIVERY_PRICING, DELIVERY_PRICING_KEY, loadPricingMap, pricingFor, type DeliveryPricing } from "../orders/pricing.js";
import { loadOrderExpirySettings, ORDER_EXPIRY_KEY, saveOrderExpirySettings, sweepExpiredOrders } from "../orders/expiry.js";
import { cancelOrder, createOrder, createQuote, hashTrackingToken, latestIntent, newTrackingToken, orderDto, orderSummary, ownOrder, payOrder, refundedTotal } from "../orders/service.js";
import { capturePayment } from "../payments/service.js";
import { getRails, resolveRail } from "../payments/rails.js";
import type { RailName } from "../payments/rail.js";
import { implement, type RouteImpl } from "../registry.js";
import type { DbExec } from "../audit.js";
import { num } from "./payments.js";
import { recordServerEvent } from "../analytics/service.js";

function railOf(r: string | undefined): RailName | undefined {
  if (r === "crypto" && !getRails().has("crypto")) throw new ApiError(409, "rail_unavailable", "Crypto payments are not accepted");
  if (r === undefined || r === "fake" || r === "paypal" || r === "crypto") return r;
  throw new ApiError(409, "rail_unavailable", `Payment method ${r} is not available yet`);
}

/** A guest session has no wallet and no crypto rail (a crypto payment needs an account to be reconciled and refunded). */
function assertGuestRail(p: Principal | null, rails: ReturnType<typeof getRails>, rail: RailName | undefined): void {
  if (!p?.anonymous) return;
  const eff = rail ?? rails.defaultRail;
  if (eff === "crypto" || (eff as string) === "wallet") throw new ApiError(403, "account_required", "Create an account to pay with this method");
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

const maskEmail = (e: string) => {
  const [l = "", d = ""] = e.split("@");
  const [h = "", ...rest] = d.split(".");
  return `${l.slice(0, 1)}***@${h.slice(0, 1)}***${rest.length ? `.${rest.join(".")}` : ""}`;
};
const maskName = (n: string | null) => (n ? n.trim().split(/\s+/).map((w) => `${w.slice(0, 1)}***`).join(" ") : null);
const maskPhone = (p: string | null) => (p ? `***${p.replace(/\D/g, "").slice(-4)}` : null);

/** Buyer and recipient contact details; PII (name, email, phone, street) is masked without customers:read. */
async function orderContact(db: DbExec, orderId: string, userIdOfOrder: string, full: boolean) {
  const c = db as unknown as Db;
  const [u0] = await c.select({ id: users.id, name: users.name, email: users.email, anon: users.isAnonymous }).from(users).where(eq(users.id, userIdOfOrder)).limit(1);
  // A guest user's own email is a placeholder: staff contact the receipt address.
  const [o] = await c.select({ receiptEmail: orders.receiptEmail }).from(orders).where(eq(orders.id, orderId)).limit(1);
  const u = { ...u0!, email: u0!.anon && o?.receiptEmail ? o.receiptEmail : u0!.email };
  const ds = await c.select().from(deliveries).where(eq(deliveries.orderId, orderId)).orderBy(deliveries.ref);
  type Snap = { recipient?: { name?: string; phone?: string }; address?: { fields?: Record<string, unknown> } };
  return {
    masked: !full,
    buyer: { id: u!.id, name: full ? u!.name : maskName(u!.name), email: full ? u!.email : maskEmail(u!.email) },
    deliveries: ds.map((d) => {
      const snap = d.addressSnapshot as Snap;
      const f = snap.address?.fields ?? {};
      const street = [f.street, f.line1, f.address, f.building].find((v) => typeof v === "string" && v) as string | undefined;
      const name = snap.recipient?.name ?? null;
      const phone = snap.recipient?.phone ?? null;
      return { deliveryId: d.id, recipientName: full ? name : maskName(name), phone: full ? phone : maskPhone(phone), street: full ? (street ?? null) : null };
    }),
  };
}

const noteDto = (n: typeof orderNotes.$inferSelect) => ({ id: n.id, orderId: n.orderId, body: n.body, authorType: n.authorType, authorId: n.authorId, createdAt: n.createdAt.toISOString() });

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
    handler: async ({ db, principal, input, client }) => {
      const uid = userId(principal);
      // A guest has no real address on file: the receipt email is required. A signed-in buyer defaults to the account email.
      // The typed address is only ever trusted for a guest; a signed-in buyer's mail always goes to the account email.
      if (principal!.anonymous && !input.receiptEmail) throw new ApiError(400, "receipt_email_required", "Enter an email address for your receipt");
      if (principal!.anonymous && !input.buyerName) throw new ApiError(400, "buyer_name_required", "Enter your name");
      const receiptEmail = principal!.anonymous ? input.receiptEmail : principal!.email ? principal!.email.toLowerCase() : undefined;
      assertGuestRail(principal, getRails(), railOf(input.rail));
      const rail = resolveRail(getRails(), railOf(input.rail), principal!.email);
      const res = await createOrder(db as unknown as Db, getRails(), { uid, actor: principal!, quoteId: input.quoteId, idempotencyKey: input.idempotencyKey, receiptEmail, buyerName: principal!.anonymous ? input.buyerName : undefined, rail });
      if (!res.replayed) {
        await recordServerEvent(db as unknown as Db, { name: "order_placed", userId: uid, client, props: { orderId: res.order.id, currency: String(res.order.currency), totalMinor: Number(res.order.totalMinor ?? 0) } });
      }
      return res;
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
      assertGuestRail(principal, getRails(), railOf(input.rail));
      const rail = resolveRail(getRails(), railOf(input.rail), principal!.email);
      const payment = await payOrder(db as unknown as Db, getRails(), uid, input.id, rail);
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
    handler: async ({ db, input, principal }) => {
      const conds: SQL[] = [];
      if (input.buyer && !principal?.scopes.includes("customers:read")) throw new ApiError(403, "forbidden", "Missing scope: customers:read (needed to search by buyer)");
      if (input.state) conds.push(eq(orders.state, input.state));
      if (input.userId) conds.push(eq(orders.userId, input.userId));
      if (input.buyer) {
        const q = `%${input.buyer.replace(/[\\%_]/g, "\\$&")}%`;
        conds.push(sql`(${orders.userId} in (select ${users.id} from ${users} where ${or(ilike(users.email, q), ilike(users.name, q))}) or ${ilike(orders.receiptEmail, q)})`);
      }
      const dc: SQL[] = [eq(deliveries.orderId, orders.id)];
      if (input.deliveryFrom) dc.push(gte(deliveries.deliveryDate, input.deliveryFrom));
      if (input.deliveryTo) dc.push(lte(deliveries.deliveryDate, input.deliveryTo));
      if (input.serviceAreaId) dc.push(eq(deliveries.serviceAreaId, input.serviceAreaId));
      if (dc.length > 1) conds.push(sql`exists (select 1 from ${deliveries} where ${and(...dc)})`);
      if (input.issue) {
        const open = sql`exists (select 1 from ${careIssues} where ${careIssues.orderId} = ${orders.id} and ${careIssues.status} <> 'resolved')`;
        conds.push(input.issue === "open" ? open : sql`not ${open}`);
      }
      return { orders: await ordersOf(db as unknown as Db, conds as never, input.limit, input.offset) };
    },
  }),
  implement(getOpsOrderRoute, {
    tags: ["ops"],
    handler: async ({ db, input, principal }) => {
      const dto = await orderDto(db, input.id);
      const full = Boolean(principal?.scopes.includes("customers:read"));
      const notes = await (db as unknown as Db).select().from(orderNotes).where(eq(orderNotes.orderId, input.id)).orderBy(orderNotes.createdAt);
      // Recipient names and the gift message are PII too: mask them like the contact block.
      const masked = full
        ? dto
        : {
            ...dto,
            deliveries: dto.deliveries.map((d) => ({ ...d, recipientName: maskName(d.recipientName), giftMessage: d.giftMessage ? "***" : null, pod: d.pod ? { ...d.pod, recipientName: maskName(d.pod.recipientName) } : d.pod })),
          };
      return { ...masked, contact: await orderContact(db, input.id, dto.userId, full), notes: notes.map(noteDto) };
    },
  }),
  implement(addOrderNoteRoute, {
    tags: ["ops"],
    handler: async ({ db, principal, input }) => {
      const c = db as unknown as Db;
      const [o] = await c.select({ id: orders.id }).from(orders).where(eq(orders.id, input.id)).limit(1);
      if (!o) throw new ApiError(404, "not_found", "Order not found");
      const [n] = await c.insert(orderNotes).values({ orderId: o.id, body: input.body, authorId: principal!.id, authorType: principal!.type, idempotencyKey: input.idempotencyKey }).onConflictDoNothing().returning();
      if (n) return noteDto(n);
      const [prior] = await c.select().from(orderNotes).where(and(eq(orderNotes.orderId, o.id), eq(orderNotes.authorId, principal!.id), eq(orderNotes.idempotencyKey, input.idempotencyKey))).limit(1);
      if (prior!.body !== input.body) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
      return noteDto(prior!);
    },
    audit: { action: "order.note", entityType: "order", entityId: (i) => i.id, after: (o) => ({ noteId: o.id, length: o.body.length }) },
  }),
  implement(opsCancelOrderRoute, {
    tags: ["ops"],
    handler: async ({ db, principal, input }) => {
      const out = await cancelOrder(db as unknown as Db, getRails(), { orderId: input.id, actor: principal!, reason: input.reason, buyer: false });
      await recordAudit(db, { actor: principal, action: "order.ops_cancel", entityType: "order", entityId: input.id, after: { reason: input.reason, refundedMinor: out.refundedMinor.toString(), refundedTotalMinor: (await refundedTotal(db, input.id)).toString() } });
      return { order: await orderDto(db, input.id), refundedMinor: num(out.refundedMinor) };
    },
    audit: { manual: true, action: "order.ops_cancel", entityType: "order", entityId: (i) => i.id },
  }),

  // ---- admin: unpaid-order expiry --------------------------------------------------------------------------
  implement(getOrderExpirySettingsRoute, { tags: ["orders"], handler: async ({ db }) => loadOrderExpirySettings(db) }),

  implement(updateOrderExpirySettingsRoute, {
    tags: ["orders"],
    handler: async ({ db, input }) => {
      const next = { unpaidOrderTtlHours: input.unpaidOrderTtlHours };
      await saveOrderExpirySettings(db, next);
      return next;
    },
    audit: {
      action: "orders.expiry_settings_update",
      entityType: "settings",
      entityId: () => ORDER_EXPIRY_KEY,
      before: async ({ db }) => loadOrderExpirySettings(db),
      after: (o, i) => ({ ...o, reason: i.reason }),
    },
  }),

  implement(runOrderExpirySweepRoute, {
    tags: ["orders"],
    handler: async ({ db, principal }) => {
      const out = await sweepExpiredOrders(db as unknown as Db);
      // Per-order audit rows are written by the sweep; this one records who triggered it.
      if (out.expired > 0) await recordAudit(db, { actor: principal, action: "orders.expiry_sweep", entityType: "settings", entityId: ORDER_EXPIRY_KEY, after: out });
      return out;
    },
    audit: { manual: true, action: "orders.expiry_sweep", entityType: "settings", entityId: () => ORDER_EXPIRY_KEY },
  }),

  // ---- admin: delivery pricing ----------------------------------------------------------------------------
  implement(getDeliveryPricingRoute, {
    tags: ["admin"],
    handler: async ({ db }) => {
      const map = await loadPricingMap(db);
      const rows = await db.select({ code: countries.code }).from(countries).orderBy(countries.code);
      return {
        pricing: rows.map((c) => {
          const cur = currencyForCountry(c.code);
          const p = pricingFor(map, c.code, cur);
          // No entry in the country's currency: shown as the (unconfigured) default so the admin can set it.
          return { countryCode: c.code as z.infer<typeof getDeliveryPricingRoute.output>["pricing"][number]["countryCode"], feeMinor: p?.pricing.feeMinor ?? 0, freeAboveMinor: p ? p.pricing.freeAboveMinor : null, currency: cur, isDefault: p?.isDefault ?? true };
        }),
      };
    },
  }),
  implement(setDeliveryPricingRoute, {
    tags: ["admin"],
    handler: async ({ db, input }) => {
      const currency = input.currency ?? currencyForCountry(input.countryCode);
      // Read-modify-write of one JSON row: lock it so concurrent edits for different countries do not lose each other.
      await (db as unknown as Db).transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${DELIVERY_PRICING_KEY}))`);
        const map = await loadPricingMap(tx, { lock: true });
        const next: Record<string, DeliveryPricing> = { default: DEFAULT_DELIVERY_PRICING, ...map, [input.countryCode]: { feeMinor: input.feeMinor, freeAboveMinor: input.freeAboveMinor, currency } };
        await tx
          .insert(settings)
          .values({ key: DELIVERY_PRICING_KEY, value: next })
          .onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
      });
      return { countryCode: input.countryCode, feeMinor: input.feeMinor, freeAboveMinor: input.freeAboveMinor, currency, isDefault: false };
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
