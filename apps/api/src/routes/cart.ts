import {
  addCartDeliveryRoute,
  addCartItemRoute,
  getCartRoute,
  removeCartDeliveryRoute,
  removeCartItemRoute,
  updateCartDeliveryRoute,
  updateCartItemRoute,
} from "@snapremote/schemas";
import { addresses, cartDeliveries, cartItems, carts, recipients } from "@snapremote/db";
import { and, eq } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { bumpCart, cartDto, openCart } from "../orders/service.js";
import { priceVariants, validateDeliveryTarget } from "../orders/pricing.js";
import { implement, type RouteImpl } from "../registry.js";

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts have a cart");
  return p.id;
}

async function ownDelivery(db: DbExec, uid: string, id: string) {
  const [row] = await db
    .select({ d: cartDeliveries, cart: carts })
    .from(cartDeliveries)
    .innerJoin(carts, eq(carts.id, cartDeliveries.cartId))
    .where(and(eq(cartDeliveries.id, id), eq(carts.userId, uid), eq(carts.status, "open")))
    .limit(1);
  if (!row) throw new ApiError(404, "not_found", "Delivery not found in your cart");
  return row;
}

async function ownItem(db: DbExec, uid: string, id: string) {
  const [row] = await db
    .select({ i: cartItems, d: cartDeliveries, cart: carts })
    .from(cartItems)
    .innerJoin(cartDeliveries, eq(cartDeliveries.id, cartItems.cartDeliveryId))
    .innerJoin(carts, eq(carts.id, cartDeliveries.cartId))
    .where(and(eq(cartItems.id, id), eq(carts.userId, uid), eq(carts.status, "open")))
    .limit(1);
  if (!row) throw new ApiError(404, "not_found", "Item not found in your cart");
  return row;
}

const audit = { entityType: "cart" } as const;
const cartId = (_i: unknown, o: { id: string | null }) => o.id;

export const cartRoutes: RouteImpl[] = [
  implement(getCartRoute, { tags: ["cart"], handler: async ({ db, principal }) => cartDto(db, userId(principal)) }),

  implement(addCartDeliveryRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const target = { recipientId: input.recipientId, addressId: input.addressId, deliveryDate: input.deliveryDate, windowId: input.windowId ?? null };
      await validateDeliveryTarget(db, uid, target);
      const cart = (await openCart(db, uid, true))!;
      await db.insert(cartDeliveries).values({ cartId: cart.id, ...target, giftMessage: input.giftMessage ?? null, giftCard: input.giftCard ?? null, hidePrices: input.hidePrices ?? false, ...(input.substitutionRule ? { substitutionRule: input.substitutionRule } : {}) });
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.add_delivery", ...audit, entityId: cartId },
  }),

  implement(updateCartDeliveryRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const { d, cart } = await ownDelivery(db, uid, input.id);
      const next = {
        recipientId: input.recipientId ?? d.recipientId,
        // A new recipient without a new address must not keep the old recipient's address.
        addressId: input.addressId ?? (input.recipientId && input.recipientId !== d.recipientId ? null : d.addressId),
        deliveryDate: input.deliveryDate ?? d.deliveryDate,
        windowId: input.windowId === undefined ? d.windowId : input.windowId,
      };
      await validateDeliveryTarget(db, uid, next);
      await db
        .update(cartDeliveries)
        .set({ ...next, giftMessage: input.giftMessage === undefined ? d.giftMessage : input.giftMessage, giftCard: input.giftCard === undefined ? d.giftCard : input.giftCard, hidePrices: input.hidePrices ?? d.hidePrices, substitutionRule: input.substitutionRule ?? d.substitutionRule })
        .where(eq(cartDeliveries.id, d.id));
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.update_delivery", ...audit, entityId: cartId },
  }),

  implement(removeCartDeliveryRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const { d, cart } = await ownDelivery(db, uid, input.id);
      await db.delete(cartDeliveries).where(eq(cartDeliveries.id, d.id));
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.remove_delivery", ...audit, entityId: cartId },
  }),

  implement(addCartItemRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const { d, cart } = await ownDelivery(db, uid, input.id);
      const country = await countryOf(db, uid, d.addressId);
      if (country) {
        const priced = await priceVariants(db, country, [input.variantId]);
        if (!priced.has(input.variantId)) throw new ApiError(409, "item_unavailable", "This item is not available for that delivery");
      }
      const [existing] = await db.select().from(cartItems).where(and(eq(cartItems.cartDeliveryId, d.id), eq(cartItems.variantId, input.variantId))).limit(1);
      if (existing) {
        const qty = Math.min(99, existing.qty + input.qty);
        await db.update(cartItems).set({ qty, ...(input.substitutionRule !== undefined ? { substitutionRule: input.substitutionRule } : {}), ...(input.note !== undefined ? { note: input.note } : {}) }).where(eq(cartItems.id, existing.id));
      } else {
        await db.insert(cartItems).values({ cartDeliveryId: d.id, variantId: input.variantId, qty: input.qty, substitutionRule: input.substitutionRule ?? null, note: input.note ?? null });
      }
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.add_item", ...audit, entityId: cartId },
  }),

  implement(updateCartItemRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const { i, cart } = await ownItem(db, uid, input.id);
      await db
        .update(cartItems)
        .set({ qty: input.qty ?? i.qty, substitutionRule: input.substitutionRule === undefined ? i.substitutionRule : input.substitutionRule, note: input.note === undefined ? i.note : input.note })
        .where(eq(cartItems.id, i.id));
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.update_item", ...audit, entityId: cartId },
  }),

  implement(removeCartItemRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const { i, cart } = await ownItem(db, uid, input.id);
      await db.delete(cartItems).where(eq(cartItems.id, i.id));
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.remove_item", ...audit, entityId: cartId },
  }),
];

async function countryOf(db: DbExec, uid: string, addressId: string | null): Promise<string | null> {
  if (!addressId) return null;
  const [a] = await db
    .select({ cc: addresses.countryCode })
    .from(addresses)
    .innerJoin(recipients, eq(recipients.id, addresses.recipientId))
    .where(and(eq(addresses.id, addressId), eq(recipients.userId, uid)))
    .limit(1);
  return a?.cc ?? null;
}
