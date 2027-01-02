import {
  addCartDeliveryRoute,
  addCartItemRoute,
  getCartRoute,
  setCartCountryRoute,
  removeCartDeliveryRoute,
  removeCartItemRoute,
  updateCartDeliveryRoute,
  updateCartItemRoute,
} from "@snapremote/schemas";
import { addresses, cartDeliveries, cartItems, carts, productVariants, recipients } from "@snapremote/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { currencyForCountry } from "@snapremote/money";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { assertNotHidden } from "../regions.js";
import { bumpCart, cartDto, openCart } from "../orders/service.js";
import { deliveryMissing, priceVariants, validateDeliveryTarget } from "../orders/pricing.js";
import { assertEnabled } from "./recipients.js";
import { implement, type RouteImpl } from "../registry.js";

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts have a cart");
  return p.id;
}

/** Finds the delivery, locks its basket (always the first lock), then re-reads it so the caller sees committed state. */
async function ownDelivery(db: DbExec, uid: string, id: string) {
  const first = await findDelivery(db, uid, id);
  await lockCart(db, first.cart.id);
  return findDelivery(db, uid, id);
}

async function findDelivery(db: DbExec, uid: string, id: string) {
  const [row] = await db
    .select({ d: cartDeliveries, cart: carts })
    .from(cartDeliveries)
    .innerJoin(carts, eq(carts.id, cartDeliveries.cartId))
    .where(and(eq(cartDeliveries.id, id), eq(carts.userId, uid), eq(carts.status, "open")))
    .limit(1);
  if (!row) throw new ApiError(404, "not_found", "Delivery not found in your cart");
  return row;
}

/** Finds the item, locks its basket (always the first lock), then re-reads it. */
async function ownItem(db: DbExec, uid: string, id: string) {
  const first = await findItem(db, uid, id);
  await lockCart(db, first.cart.id);
  return findItem(db, uid, id);
}

async function findItem(db: DbExec, uid: string, id: string) {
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

/**
 * Serialises writers on one basket (READ COMMITTED handlers). Always the first lock a basket write takes, so the order is consistent;
 * plain SELECTs before it take no row locks. Returns the fresh cart row.
 */
export async function lockCart(db: DbExec, id: string): Promise<typeof carts.$inferSelect> {
  const [row] = await db.select().from(carts).where(eq(carts.id, id)).for("update");
  if (!row) throw new ApiError(404, "not_found", "Cart not found");
  return row;
}

const audit = { entityType: "cart" } as const;
const cartId = (_i: unknown, o: { id: string | null }) => o.id;

export const cartRoutes: RouteImpl[] = [
  implement(getCartRoute, { tags: ["cart"], handler: async ({ db, principal }) => cartDto(db, userId(principal)) }),

  implement(setCartCountryRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      await assertEnabled(db, input.countryCode);
      const cart = (await openCart(db, uid, true, input.countryCode))!;
      await setRegion(db, cart, input.region);
      await rebaseEmptyCart(db, cart, input.countryCode, true);
      return cartDto(db, uid);
    },
    audit: { action: "cart.set_country", ...audit, entityId: cartId },
  }),

  implement(addCartDeliveryRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const target = { recipientId: input.recipientId ?? null, addressId: input.addressId ?? null, deliveryDate: input.asap ? null : input.deliveryDate ?? null, windowId: input.asap ? null : input.windowId ?? null, asap: input.asap ?? false };
      if (input.countryCode) await assertEnabled(db, input.countryCode);
      let cart = (await openCart(db, uid, true, input.countryCode ?? null))!;
      await setRegion(db, cart, input.region);
      if (input.countryCode) cart = await rebaseEmptyCart(db, cart, input.countryCode);
      cart = await lockCart(db, cart.id);
      await checkTarget(db, uid, cart, target);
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
      // ASAP and a fixed date/window are mutually exclusive: picking a date turns ASAP off, picking ASAP clears date and window.
      const asap = input.asap ?? (input.deliveryDate ? false : d.asap);
      const next = {
        asap,
        recipientId: input.recipientId ?? d.recipientId,
        // A new recipient without a new address must not keep the old recipient's address.
        addressId: input.addressId ?? (input.recipientId && input.recipientId !== d.recipientId ? null : d.addressId),
        deliveryDate: asap ? null : input.deliveryDate ?? d.deliveryDate,
        windowId: asap ? null : input.windowId === undefined ? d.windowId : input.windowId,
      };
      await checkTarget(db, uid, cart, next);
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
      const country = (await countryOf(db, uid, d.addressId)) ?? cart.countryCode;
      if (country) {
        const priced = await priceVariants(db, country, [input.variantId]);
        const p = priced.get(input.variantId);
        if (!p) throw new ApiError(409, "item_unavailable", "This item is not available for that delivery");
        if (p.currency !== cart.currency) throw new ApiError(409, "currency_mismatch", `This item is priced in ${p.currency} but your basket is in ${cart.currency}`);
        await assertNotHidden(db, cart.region, [p.productId]);
      } else {
        const [v] = await db.select({ productId: productVariants.productId }).from(productVariants).where(eq(productVariants.id, input.variantId)).limit(1);
        if (v) await assertNotHidden(db, cart.region, [v.productId]);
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

/** Records the buyer region on the basket (it only decides which products are hidden; the delivery country stays Iran). */
export async function setRegion(db: DbExec, cart: typeof carts.$inferSelect, region: string | undefined): Promise<void> {
  if (!region || cart.region === region) return;
  await db.update(carts).set({ region }).where(eq(carts.id, cart.id));
  cart.region = region;
}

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

type Target = { recipientId: string | null; addressId: string | null; deliveryDate: string | null; windowId: string | null; asap?: boolean };

/**
 * A delivery may be built up piece by piece (basket first, address at checkout): a complete target gets the full check,
 * a partial one only checks what is set. Either way the address country must be the cart's country (409 country_mismatch).
 */
async function checkTarget(db: DbExec, uid: string, cart: typeof carts.$inferSelect, t: Target): Promise<void> {
  if (!deliveryMissing(t)) {
    const v = await validateDeliveryTarget(db, uid, t);
    await matchCountry(db, cart, v.countryCode);
    return;
  }
  if (t.recipientId) {
    const [r] = await db.select({ id: recipients.id }).from(recipients).where(and(eq(recipients.id, t.recipientId), eq(recipients.userId, uid), isNull(recipients.archivedAt))).limit(1);
    if (!r) throw new ApiError(404, "not_found", "Recipient not found");
  }
  if (t.addressId) {
    const [a] = await db
      .select({ cc: addresses.countryCode, rid: addresses.recipientId })
      .from(addresses)
      .innerJoin(recipients, eq(recipients.id, addresses.recipientId))
      .where(and(eq(addresses.id, t.addressId), eq(recipients.userId, uid), isNull(addresses.archivedAt)))
      .limit(1);
    if (!a || (t.recipientId && a.rid !== t.recipientId)) throw new ApiError(404, "not_found", "Address not found");
    await matchCountry(db, cart, a.cc);
  }
}

/**
 * Follows a shop-country switch: a basket with no items and no delivery address is re-based on the new country and its empty
 * deliveries are cleared. With items it keeps its country (the shop warns); with an address it is refused (409) when `strict`.
 */
async function rebaseEmptyCart(db: DbExec, cart: typeof carts.$inferSelect, country: string, strict = false): Promise<typeof carts.$inferSelect> {
  cart = await lockCart(db, cart.id);
  if (cart.countryCode === country) {
    // Same country: the currency must still follow it (e.g. a basket whose country was set before currencies followed it).
    const currency = currencyForCountry(country);
    if (cart.currency === currency) return cart;
    await db.update(carts).set({ currency }).where(eq(carts.id, cart.id));
    return { ...cart, currency };
  }
  const ds = await db.select({ id: cartDeliveries.id, addressId: cartDeliveries.addressId, packagePlanId: cartDeliveries.packagePlanId }).from(cartDeliveries).where(eq(cartDeliveries.cartId, cart.id));
  const hasAddress = ds.some((d) => d.addressId);
  const items = ds.length ? await db.select({ id: cartItems.id }).from(cartItems).where(inArray(cartItems.cartDeliveryId, ds.map((d) => d.id))).limit(1) : [];
  // A package counts as content just like an item.
  const hasContent = items.length > 0 || ds.some((d) => d.packagePlanId);
  if (hasAddress) {
    if (strict) throw new ApiError(409, "country_mismatch", `A delivery in your basket already has an address in ${cart.countryCode}. Remove it or start a new basket to change country`);
    return cart;
  }
  if (hasContent) {
    if (strict) throw new ApiError(409, "country_mismatch", `Your basket already has items for ${cart.countryCode}. Remove them or start a new basket to change country`);
    return cart;
  }
  // Delete only deliveries that are still empty at delete time, so a concurrently added item is never lost through the cascade.
  if (ds.length) {
    const gone = await db.delete(cartDeliveries).where(and(inArray(cartDeliveries.id, ds.map((d) => d.id)), isNull(cartDeliveries.packagePlanId), sql`not exists (select 1 from ${cartItems} where ${cartItems.cartDeliveryId} = ${cartDeliveries.id})`)).returning({ id: cartDeliveries.id });
    if (gone.length !== ds.length) throw new ApiError(409, "country_mismatch", `Your basket changed while switching country. Try again`);
  }
  // The basket is empty here, so its currency follows the new country (every country charges in EUR).
  const currency = currencyForCountry(country);
  await db.update(carts).set({ countryCode: country, currency }).where(eq(carts.id, cart.id));
  return { ...cart, countryCode: country, currency };
}

async function matchCountry(db: DbExec, cart: typeof carts.$inferSelect, country: string): Promise<void> {
  if (cart.countryCode && cart.countryCode !== country) {
    throw new ApiError(409, "country_mismatch", `This address is in ${country} but your basket is for ${cart.countryCode}. Choose an address there, or switch country and start a new basket`);
  }
  if (cart.countryCode) {
    const currency = currencyForCountry(country);
    if (cart.currency !== currency) await db.update(carts).set({ currency }).where(eq(carts.id, cart.id));
    return;
  }
  // Atomic set-if-null, then re-check: a concurrent request may have set another country first.
  // The currency always follows the country (cart items store no prices).
  const [won] = await db.update(carts).set({ countryCode: country, currency: currencyForCountry(country) }).where(and(eq(carts.id, cart.id), isNull(carts.countryCode))).returning({ id: carts.id });
  if (won) return;
  const [now] = await db.select({ c: carts.countryCode }).from(carts).where(eq(carts.id, cart.id)).limit(1);
  if (now?.c && now.c !== country) throw new ApiError(409, "country_mismatch", `This address is in ${country} but your basket is for ${now.c}. Choose an address there, or switch country and start a new basket`);
}
