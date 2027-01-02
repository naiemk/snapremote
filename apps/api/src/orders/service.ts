import { createHash, randomBytes } from "node:crypto";
import { currencyForCountry } from "@snapremote/money";
import { assertAccountLive } from "../account/guard.js";
import {
  addresses,
  cartDeliveries,
  cartItems,
  countries,
  carts,
  checkoutQuotes,
  deliveries,
  orderEvents,
  packageItems,
  packagePlanPrices,
  packagePlans,
  orderItems,
  orders,
  paymentIntents,
  productVariants,
  productTranslations,
  proofsOfDelivery,
  refunds,
  users,
  substitutions,
  type Db,
  auditLog,
} from "@snapremote/db";
import { assertCheckoutCompliance, assertPoliciesAccepted, screenOrder } from "../compliance/service.js";
import type { CartDto, GiftCard, OrderDto, QuoteDto } from "@snapremote/schemas";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { postRevenueRecognition, createPaymentIntent, refundAcrossPayments } from "../payments/service.js";
import type { Rails } from "../payments/rails.js";
import type { RailName } from "../payments/rail.js";
import { num } from "../routes/payments.js";
import { rewardReferralOnDelivery } from "../referrals/service.js";
import { transitionDelivery, syncOrderState, type Tx } from "./machine.js";
import { expandPackage, resolveVersion } from "../packages/service.js";
import { assertNotHidden } from "../regions.js";
import { deliveryFee, loadPricingMap, pricingOrRefuse, priceVariants, validateDeliveryTarget } from "./pricing.js";

export const QUOTE_TTL_MS = 15 * 60 * 1000;
export const hashTrackingToken = (t: string) => createHash("sha256").update(t).digest("hex");
export const newTrackingToken = () => randomBytes(24).toString("base64url");

// ---- cart ----------------------------------------------------------------------------------------------------
export async function openCart(db: DbExec, uid: string, create: boolean, countryCode: string | null = null) {
  const [c] = await db.select().from(carts).where(and(eq(carts.userId, uid), eq(carts.status, "open"))).orderBy(desc(carts.createdAt)).limit(1);
  if (c && !c.countryCode && countryCode) {
    // Fill a missing country only while no delivery has an address; otherwise it is the address country.
    const [addr] = await db
      .select({ cc: addresses.countryCode })
      .from(cartDeliveries)
      .innerJoin(addresses, eq(addresses.id, cartDeliveries.addressId))
      .where(eq(cartDeliveries.cartId, c.id))
      .limit(1);
    const cc = addr?.cc ?? countryCode;
    // The cart's currency always follows its country (cart items store no prices, so this is safe at any time).
    const [won] = await db.update(carts).set({ countryCode: cc, currency: currencyForCountry(cc) }).where(and(eq(carts.id, c.id), isNull(carts.countryCode))).returning();
    // A concurrent request set the country first: report what is stored, not what we wanted.
    if (!won) return (await db.select().from(carts).where(eq(carts.id, c.id)).limit(1))[0] ?? c;
    return won;
  }
  if (c || !create) return c ?? null;
  const [row] = await db.insert(carts).values({ userId: uid, currency: currencyForCountry(countryCode), countryCode }).returning();
  return row!;
}

export async function bumpCart(db: DbExec, cartId: string): Promise<void> {
  await db.update(carts).set({ version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.id, cartId));
}

export async function cartDto(db: DbExec, uid: string): Promise<CartDto> {
  const cart = await openCart(db, uid, false);
  if (!cart) return { id: null, version: 0, currency: currencyForCountry(null), countryCode: null, region: null, deliveries: [], subtotalMinor: 0 };
  const ds = await db.select().from(cartDeliveries).where(eq(cartDeliveries.cartId, cart.id)).orderBy(asc(cartDeliveries.createdAt), asc(cartDeliveries.id));
  const items = ds.length ? await db.select().from(cartItems).where(inArray(cartItems.cartDeliveryId, ds.map((d) => d.id))).orderBy(asc(cartItems.id)) : [];
  const addrs = ds.some((d) => d.addressId) ? await db.select().from(addresses).where(inArray(addresses.id, ds.flatMap((d) => (d.addressId ? [d.addressId] : [])))) : [];
  const vs = items.length ? await db.select({ id: productVariants.id, sku: productVariants.sku, vname: productVariants.name, pid: productVariants.productId }).from(productVariants).where(inArray(productVariants.id, items.map((i) => i.variantId))) : [];
  const sku = new Map(vs.map((v) => [v.id, v.sku]));
  const vname = new Map(vs.map((v) => [v.id, (typeof v.vname === "object" && v.vname !== null && !Array.isArray(v.vname) ? v.vname : typeof v.vname === "string" ? { en: v.vname } : {}) as Record<string, string>]));
  const pts = vs.length ? await db.select({ pid: productTranslations.productId, locale: productTranslations.locale, name: productTranslations.name }).from(productTranslations).where(and(inArray(productTranslations.productId, vs.map((v) => v.pid)), eq(productTranslations.approved, true))) : [];
  const namesByProduct = new Map<string, Record<string, string>>();
  for (const x of pts) namesByProduct.set(x.pid, { ...(namesByProduct.get(x.pid) ?? {}), [x.locale]: x.name });
  const productOf = new Map(vs.map((v) => [v.id, v.pid]));
  const pname = (variantId: string) => namesByProduct.get(productOf.get(variantId) ?? "") ?? {};
  // Prices come from the address country, or the shop country the cart was started in while no address is chosen yet.
  const country = (d: (typeof ds)[number]) => addrs.find((a) => a.id === d.addressId)?.countryCode ?? cart.countryCode ?? null;
  const priced = new Map<string, Awaited<ReturnType<typeof priceVariants>>>();
  for (const d of ds) {
    const cc = country(d);
    if (cc && !priced.has(cc)) priced.set(cc, await priceVariants(db, cc, [...new Set(items.map((i) => i.variantId))]));
  }
  let total = 0;
  const out = [];
  for (const d of ds) {
    const cc = country(d);
    const lines = items
      .filter((i) => i.cartDeliveryId === d.id)
      .map((i) => {
        const p = cc ? priced.get(cc)?.get(i.variantId) : undefined;
        const unit = p ? num(p.amountMinor) : null;
        return { id: i.id, variantId: i.variantId, sku: sku.get(i.variantId) ?? "", productName: pname(i.variantId), variantName: vname.get(i.variantId) ?? {}, qty: i.qty, unitPriceMinor: unit, lineTotalMinor: unit === null ? null : unit * i.qty, substitutionRule: i.substitutionRule, note: i.note };
      });
    const pkg = d.packagePlanId ? await cartPackageBlock(db, d.packagePlanId, cc, d.deliveryDate) : null;
    // The package line counts at its price (retail of its contents minus the package discount).
    const subtotal = lines.reduce((s, l) => s + (l.lineTotalMinor ?? 0), 0) + (pkg?.priceMinor ?? 0);
    total += subtotal;
    out.push({ id: d.id, recipientId: d.recipientId, addressId: d.addressId, countryCode: cc, deliveryDate: d.deliveryDate, windowId: d.windowId, asap: d.asap, giftMessage: d.giftMessage, giftCard: (d.giftCard as GiftCard | null), hidePrices: d.hidePrices, substitutionRule: d.substitutionRule, items: lines, package: pkg, subtotalMinor: subtotal });
  }
  return { id: cart.id, version: cart.version, currency: cart.currency, countryCode: (cart.countryCode as CartDto["countryCode"]) ?? null, region: (cart.region as CartDto["region"]) ?? null, deliveries: out, subtotalMinor: total };
}

async function cartPackageBlock(db: DbExec, planId: string, country: string | null, date: string | null): Promise<NonNullable<CartDto["deliveries"][number]["package"]>> {
  const [plan] = await db.select().from(packagePlans).where(eq(packagePlans.id, planId)).limit(1);
  const base = { planId, slug: plan?.slug ?? "", name: (plan?.name ?? {}) as Record<string, string>, priceMinor: null as number | null, retailMinor: null as number | null, items: [] as Array<{ variantId: string; qty: number; kind: "core" | "flexible" }> };
  if (!plan || !country) return base;
  const [price] = await db.select().from(packagePlanPrices).where(and(eq(packagePlanPrices.planId, planId), eq(packagePlanPrices.countryCode, country))).limit(1);
  if (price) base.priceMinor = num(price.priceMinor);
  if (!date) return base;
  const v = await resolveVersion(db, planId, date);
  if (!v) return base;
  const items = await db.select().from(packageItems).where(eq(packageItems.versionId, v.id));
  base.items = items.map((i) => ({ variantId: i.variantId, qty: i.qty, kind: i.kind as "core" | "flexible" }));
  const priced = await priceVariants(db, country, items.map((i) => i.variantId));
  if (items.every((i) => priced.has(i.variantId))) base.retailMinor = items.reduce((s, i) => s + num(priced.get(i.variantId)!.amountMinor) * i.qty, 0);
  return base;
}

// ---- quote ---------------------------------------------------------------------------------------------------
export type QuoteBody = Omit<QuoteDto, "quoteId" | "expiresAt">;

const CURRENCY_NAMES: Record<string, string> = { USD: "US dollars (USD)", EUR: "euros (EUR)" };

/** The honesty terms shown with a quote; the charge currency is the cart currency. */
export const quoteTerms = (currency: string): string[] => [
  `You are charged in ${CURRENCY_NAMES[currency] ?? currency}. The total shown is the total you pay; there are no hidden fees.`,
  "Your payment is taken through the payment method you choose at the next step, and is only captured when you confirm.",
  "The delivery date is our target, not a guarantee. We will tell you if it changes.",
  "If an item is unavailable we substitute only as you chose for that delivery. We never charge more for a substitute without your consent.",
];

/** Re-validates the whole cart and prices it. Throws 409 with a specific code for anything that is no longer true. */
function assertCartCountry(cart: { countryCode: string | null }, country: string): void {
  if (cart.countryCode && cart.countryCode !== country) throw new ApiError(409, "country_mismatch", `A delivery address is in ${country} but your basket is for ${cart.countryCode}`);
}

export async function buildQuote(db: DbExec, uid: string, cartId?: string): Promise<{ cart: typeof carts.$inferSelect; body: QuoteBody }> {
  // cartId is for trusted internal callers only (subscription cycles use a dedicated cart that is not the buyer's open cart).
  // A cart must belong to the caller (or be a user-less system cart): another buyer's cart id is treated as no cart.
  const byId = cartId ? ((await db.select().from(carts).where(and(eq(carts.id, cartId), eq(carts.status, "open"))).limit(1))[0] ?? null) : null;
  const cart = cartId ? (byId && (byId.userId === null || byId.userId === uid) ? byId : null) : await openCart(db, uid, false);
  if (!cart) throw new ApiError(409, "cart_empty", "Your cart is empty");
  const ds = await db.select().from(cartDeliveries).where(eq(cartDeliveries.cartId, cart.id)).orderBy(asc(cartDeliveries.createdAt), asc(cartDeliveries.id));
  if (!ds.length) throw new ApiError(409, "cart_empty", "Your cart is empty");
  const items = await db.select().from(cartItems).where(inArray(cartItems.cartDeliveryId, ds.map((d) => d.id)));
  const pmap = await loadPricingMap(db);
  const lists = new Map<string, number>();
  const outDeliveries: QuoteBody["deliveries"] = [];
  let subtotal = 0;
  let fees = 0;
  let waived = 0;
  let discount = 0;
  const hiddenCheck: string[] = [];
  for (const d of ds) {
    const target = await validateDeliveryTarget(db, uid, d);
    assertCartCountry(cart, target.countryCode);
    const mine = items.filter((i) => i.cartDeliveryId === d.id);
    if (!mine.length && !d.packagePlanId) throw new ApiError(409, "cart_incomplete", "Every delivery needs at least one item");
    const priced = await priceVariants(db, target.countryCode, mine.map((i) => i.variantId));
    const lines: QuoteBody["deliveries"][number]["lines"] = mine.map((i) => {
      const p = priced.get(i.variantId);
      if (!p) throw new ApiError(409, "item_unavailable", "An item in your cart is no longer available for this delivery");
      if (p.currency !== cart.currency) throw new ApiError(409, "currency_mismatch", "Item currency does not match the cart");
      lists.set(p.priceListId, p.priceListVersion);
      hiddenCheck.push(p.productId);
      const unit = num(p.amountMinor);
      return { variantId: i.variantId, sku: p.sku, qty: i.qty, unitPriceMinor: unit, lineTotalMinor: unit * i.qty, priceListId: p.priceListId, priceListVersion: p.priceListVersion };
    });
    // A package expands into its weekly contents at retail; the package price shows up as a discount on the order.
    let pkgInfo: { planId: string; versionId: string; discountMinor: number } | null = null;
    if (d.packagePlanId) {
      const ex = await expandPackage(db, d.packagePlanId, target.countryCode, target.deliveryDate);
      if (ex.currency !== cart.currency) throw new ApiError(409, "currency_mismatch", "Package currency does not match the cart");
      for (const l of ex.lines) {
        lists.set(l.priced.priceListId, l.priced.priceListVersion);
        hiddenCheck.push(l.priced.productId);
        lines.push({ variantId: l.item.variantId, sku: l.priced.sku, qty: l.item.qty, unitPriceMinor: l.unitPriceMinor, lineTotalMinor: l.lineTotalMinor, priceListId: l.priced.priceListId, priceListVersion: l.priced.priceListVersion, packageVersionId: ex.version.id });
      }
      pkgInfo = { planId: ex.plan.id, versionId: ex.version.id, discountMinor: ex.discountMinor };
    }
    const sub = lines.reduce((s, l) => s + l.lineTotalMinor, 0);
    // Delivery is included with a package; the fee and free-delivery threshold only count the non-package lines.
    const plainSub = lines.filter((l) => !l.packageVersionId).reduce((a, l) => a + l.lineTotalMinor, 0);
    const dp = pricingOrRefuse(pmap, target.countryCode, cart.currency);
    const fee = pkgInfo && !plainSub ? { feeMinor: 0, free: true, amountToFreeMinor: null } : deliveryFee(plainSub, dp);
    // Display only: a fee waived by the free-delivery threshold is shown at its normal amount plus a discount line; the total is unchanged.
    const feeWaived = !(pkgInfo && !plainSub) && fee.free ? dp.feeMinor : 0;
    subtotal += sub;
    fees += fee.feeMinor;
    waived += feeWaived;
    discount += pkgInfo?.discountMinor ?? 0;
    outDeliveries.push({
      cartDeliveryId: d.id,
      recipientName: target.recipient.name,
      countryCode: target.countryCode,
      deliveryDate: target.deliveryDate,
      windowId: target.windowId,
      asap: target.asap,
      lines,
      ...(pkgInfo ? { packagePlanId: pkgInfo.planId, packageVersionId: pkgInfo.versionId, packageDiscountMinor: pkgInfo.discountMinor } : {}),
      subtotalMinor: sub,
      deliveryFeeMinor: fee.feeMinor,
      deliveryFeeWaivedMinor: feeWaived,
      freeDelivery: fee.free,
      amountToFreeDeliveryMinor: fee.amountToFreeMinor,
    });
  }
  await assertNotHidden(db, cart.region, hiddenCheck);
  const result = {
    cart,
    body: {
      currency: cart.currency,
      deliveries: outDeliveries,
      subtotalMinor: subtotal,
      deliveryFeeMinor: fees,
      deliveryFeeWaivedMinor: waived,
      discountMinor: discount,
      totalMinor: subtotal + fees - discount,
      priceListVersions: [...lists].map(([priceListId, version]) => ({ priceListId, version })),
      fxRateId: null,
      terms: quoteTerms(cart.currency),
    },
  };
  await assertCheckoutCompliance(db, uid, result.body, new Map(ds.map((d) => [d.id, d.recipientId])));
  return result;
}

export async function createQuote(db: DbExec, uid: string, cartId?: string): Promise<QuoteDto> {
  const { cart, body } = await buildQuote(db, uid, cartId);
  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS);
  const [row] = await db
    .insert(checkoutQuotes)
    .values({ userId: uid, cartId: cart.id, cartVersion: cart.version, currency: body.currency, totalMinor: BigInt(body.totalMinor), snapshot: body, expiresAt })
    .returning();
  return { quoteId: row!.id, expiresAt: expiresAt.toISOString(), ...body };
}

// ---- order creation ---------------------------------------------------------------------------------------------
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const randomRef = (n: number) => Array.from(randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join("");

async function orderByKey(db: DbExec, uid: string, key: string) {
  const [o] = await db.select().from(orders).where(and(eq(orders.userId, uid), eq(orders.idempotencyKey, key))).limit(1);
  return o ?? null;
}

export interface CreateOrderArgs {
  uid: string;
  /** null = the system (e.g. the subscription job). */
  actor: Principal | null;
  quoteId: string;
  idempotencyKey: string;
  rail?: RailName;
  /** Lowercased receipt address; omitted = the account email (system-created orders). */
  receiptEmail?: string;
  /** Guest checkout: the buyer's real name, stored on the guest user so sanctions screening sees it. */
  buyerName?: string;
}

/** Guest abuse limit: orders (hence receipt mails) per receipt address per hour. */

export async function createOrder(db: Db, rails: Rails, a: CreateOrderArgs): Promise<{ order: OrderDto; payment: PaymentStart; replayed: boolean }> {
  let order = await orderByKey(db, a.uid, a.idempotencyKey);
  let replayed = Boolean(order);
  if (order && order.quoteId !== a.quoteId) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with a different quote");
  if (!order) {
    try {
      order = await db.transaction((tx) => insertOrder(tx, a));
    } catch (e) {
      // A concurrent request with the same key either hit the unique index or waited on the quote lock and found it consumed.
      const raced = (e as { code?: string }).code === "23505" || (e instanceof ApiError && e.code === "quote_consumed");
      if (!raced) throw e;
      order = await orderByKey(db, a.uid, a.idempotencyKey);
      if (!order) throw e;
      if (order.quoteId !== a.quoteId) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with a different quote");
      replayed = true;
    }
  }
  const payment = await startPayment(db, rails, order, a.rail);
  return { order: await orderDto(db, order.id), payment, replayed };
}

async function insertOrder(tx: Tx, a: CreateOrderArgs) {
  await assertAccountLive(tx, a.uid);
  const [who] = await tx.select({ anon: users.isAnonymous }).from(users).where(eq(users.id, a.uid)).limit(1);
  if (who?.anon) {
    if (a.buyerName) await tx.update(users).set({ name: a.buyerName, updatedAt: new Date() }).where(eq(users.id, a.uid));
  }
  const [quote] = await tx.select().from(checkoutQuotes).where(and(eq(checkoutQuotes.id, a.quoteId), eq(checkoutQuotes.userId, a.uid))).for("update");
  if (!quote) throw new ApiError(404, "not_found", "Quote not found");
  if (quote.consumedAt) throw new ApiError(409, "quote_consumed", "This quote was already used");
  if (quote.expiresAt <= new Date()) throw new ApiError(409, "quote_expired", "This quote has expired; review your cart and check out again");
  const [cart] = await tx.select().from(carts).where(eq(carts.id, quote.cartId)).for("update");
  if (!cart || cart.status !== "open" || cart.version !== quote.cartVersion) throw new ApiError(409, "cart_changed", "Your cart changed after the quote; check out again");
  await assertPoliciesAccepted(tx, a.uid);
  const { body } = await buildQuote(tx, a.uid, cart.id);
  if (BigInt(body.totalMinor) !== quote.totalMinor) throw new ApiError(409, "price_changed", "Prices changed since the quote; check out again");

  const ref = `SR-${String(new Date().getUTCFullYear()).slice(2)}-${randomRef(6)}`;
  const [order] = await tx
    .insert(orders)
    .values({
      ref,
      userId: a.uid,
      receiptEmail: a.receiptEmail ?? null,
      cartId: cart.id,
      currency: body.currency,
      subtotalMinor: BigInt(body.subtotalMinor),
      deliveryFeeMinor: BigInt(body.deliveryFeeMinor),
      discountMinor: BigInt(body.discountMinor),
      totalMinor: BigInt(body.totalMinor),
      placedAt: new Date(),
      idempotencyKey: a.idempotencyKey,
      quoteId: quote.id,
    })
    .returning();
  const cds = await tx.select().from(cartDeliveries).where(eq(cartDeliveries.cartId, cart.id));
  const cItems = await tx.select().from(cartItems).where(inArray(cartItems.cartDeliveryId, cds.map((d) => d.id)));
  let n = 0;
  for (const qd of body.deliveries) {
    n += 1;
    const cd = cds.find((c) => c.id === qd.cartDeliveryId)!;
    const target = await validateDeliveryTarget(tx, a.uid, cd);
    assertCartCountry(cart, target.countryCode);
    const [d] = await tx
      .insert(deliveries)
      .values({
        orderId: order!.id,
        ref: `${ref}-D${n}`,
        recipientId: target.recipient.id,
        addressSnapshot: {
          recipient: { name: target.recipient.name, phone: target.recipient.phone },
          address: { id: target.address.id, countryCode: target.address.countryCode, fields: target.address.fields, lat: target.address.lat, lng: target.address.lng, confirmedAt: target.address.confirmedAt?.toISOString() ?? null },
        },
        countryCode: target.countryCode,
        serviceAreaId: target.serviceAreaId,
        deliveryDate: target.deliveryDate,
        windowId: target.windowId,
        asap: target.asap,
        deliveryFeeMinor: BigInt(qd.deliveryFeeMinor),
        discountMinor: BigInt(qd.packageDiscountMinor ?? 0),
        currency: body.currency,
        giftMessage: cd.giftMessage,
        giftCard: cd.giftCard,
        hidePrices: cd.hidePrices,
        substitutionRule: cd.substitutionRule,
        // NOT NULL + unique column: an unguessable placeholder, no token exists until one is issued (rotateTrackingToken).
        trackingTokenHash: `unissued:${randomBytes(16).toString("hex")}`,
      })
      .returning();
    const priced = await priceVariants(tx, target.countryCode, qd.lines.map((l) => l.variantId));
    for (const l of qd.lines) {
      const p = priced.get(l.variantId)!;
      const ci = l.packageVersionId ? null : cItems.find((c) => c.cartDeliveryId === cd.id && c.variantId === l.variantId)!;
      await tx.insert(orderItems).values({
        orderId: order!.id,
        deliveryId: d!.id,
        variantId: l.variantId,
        nameSnapshot: p.name,
        unit: p.unit,
        priceListId: l.priceListId,
        priceListVersion: l.priceListVersion,
        qty: l.qty,
        unitPriceMinor: BigInt(l.unitPriceMinor),
        lineTotalMinor: BigInt(l.lineTotalMinor),
        currency: body.currency,
        substitutionRule: ci ? ci.substitutionRule : cd.substitutionRule,
        packageVersionId: l.packageVersionId ?? null,
      });
    }
  }
  // Sanctions screening: a hit holds the order for staff review (payment is refused until it is released).
  await screenOrder(tx, { id: order!.id, userId: a.uid }, a.actor);
  await tx.update(carts).set({ status: "converted", version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.id, cart.id));
  await tx.update(checkoutQuotes).set({ consumedAt: new Date() }).where(eq(checkoutQuotes.id, quote.id));
  await tx.insert(orderEvents).values({ orderId: order!.id, type: "order_created", toState: "draft", actorId: a.actor?.id ?? null, actorType: a.actor?.type ?? "system", data: { quoteId: quote.id } });
  await recordAudit(tx, { actor: a.actor, action: "order.create", entityType: "order", entityId: order!.id, after: { ref, totalMinor: body.totalMinor, deliveries: n, quoteId: quote.id } });
  return order!;
}

export interface PaymentStart {
  intentId: string;
  rail: "fake" | "paypal" | "crypto" | "wallet";
  state: "created" | "pending" | "confirmed" | "underpaid" | "overpaid" | "expired" | "failed";
  amountMinor: number;
  approvalUrl: string | null;
}

async function startPayment(db: Db, rails: Rails, order: typeof orders.$inferSelect, rail?: RailName): Promise<PaymentStart> {
  if (order.state === "draft" || order.state === "awaiting_payment") {
    const { intent, approvalUrl } = await createPaymentIntent(db, rails, { orderId: order.id, rail, idempotencyKey: `order:${order.id}:${rail ?? rails.defaultRail}` });
    return { intentId: intent.id, rail: intent.rail, state: intent.state, amountMinor: num(intent.amountMinor), approvalUrl };
  }
  const [intent] = await db.select().from(paymentIntents).where(eq(paymentIntents.orderId, order.id)).orderBy(desc(paymentIntents.createdAt)).limit(1);
  if (!intent) throw new ApiError(409, "order_not_payable", `Order is ${order.state}`);
  return { intentId: intent.id, rail: intent.rail, state: intent.state, amountMinor: num(intent.amountMinor), approvalUrl: null };
}

// ---- order read model ---------------------------------------------------------------------------------------------
export async function ownOrder(db: DbExec, uid: string, id: string) {
  const [o] = await db.select().from(orders).where(and(eq(orders.id, id), eq(orders.userId, uid))).limit(1);
  if (!o) throw new ApiError(404, "not_found", "Order not found");
  return o;
}

export const orderSummary = (o: typeof orders.$inferSelect) => ({
  id: o.id,
  ref: o.ref,
  userId: o.userId,
  state: o.state,
  currency: o.currency,
  subtotalMinor: num(o.subtotalMinor),
  deliveryFeeMinor: num(o.deliveryFeeMinor ?? 0n),
  discountMinor: num(o.discountMinor ?? 0n),
  totalMinor: num(o.totalMinor),
  placedAt: o.placedAt?.toISOString() ?? null,
  paidAt: o.paidAt?.toISOString() ?? null,
  createdAt: o.createdAt.toISOString(),
  complianceHold: o.complianceHold,
  receiptEmail: o.receiptEmail,
});

export async function orderDto(db: DbExec, id: string): Promise<OrderDto> {
  const [o] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!o) throw new ApiError(404, "not_found", "Order not found");
  const ds = await db.select().from(deliveries).where(eq(deliveries.orderId, id)).orderBy(asc(deliveries.ref));
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, id)).orderBy(asc(orderItems.createdAt), asc(orderItems.id));
  const subs = items.length ? await db.select().from(substitutions).where(inArray(substitutions.orderItemId, items.map((i) => i.id))).orderBy(asc(substitutions.createdAt)) : [];
  const pods = ds.length ? await db.select().from(proofsOfDelivery).where(inArray(proofsOfDelivery.deliveryId, ds.map((d) => d.id))) : [];
  type Snap = { recipient?: { name?: string }; address?: { id?: string; confirmedAt?: string | null } };
  const addrIds = ds.flatMap((d) => (d.addressSnapshot as Snap).address?.id ?? []);
  const live = addrIds.length ? await db.select({ id: addresses.id, confirmedAt: addresses.confirmedAt, updatedAt: addresses.updatedAt }).from(addresses).where(inArray(addresses.id, addrIds)) : [];
  const evs = await db.select().from(orderEvents).where(eq(orderEvents.orderId, id)).orderBy(asc(orderEvents.id));
  return {
    ...orderSummary(o),
    deliveries: ds.map((d) => {
      const pod = pods.find((p) => p.deliveryId === d.id);
      const snap = d.addressSnapshot as Snap;
      const liveAddr = live.find((a) => a.id === snap.address?.id);
      return {
        id: d.id,
        ref: d.ref,
        state: d.state,
        recipientId: d.recipientId,
        recipientName: snap.recipient?.name ?? null,
        // Badge comes from the order-time snapshot (ops delivers to the snapshot); the flag warns when the live address moved on.
        addressConfirmedAt: snap.address?.confirmedAt ?? null,
        addressChangedAfterOrder: !!liveAddr && [liveAddr.confirmedAt, liveAddr.updatedAt].some((t) => !!t && t > o.createdAt),
        countryCode: d.countryCode,
        deliveryDate: d.deliveryDate,
        windowId: d.windowId,
        asap: d.asap,
        deliveryFeeMinor: num(d.deliveryFeeMinor ?? 0n),
        giftMessage: d.giftMessage,
        giftCard: d.giftCard as GiftCard | null,
        hidePrices: d.hidePrices,
        substitutionRule: d.substitutionRule,
        items: items
          .filter((i) => i.deliveryId === d.id)
          .map((i) => ({
            id: i.id,
            variantId: i.variantId,
            name: i.nameSnapshot as Record<string, string>,
            unit: i.unit,
            qty: i.qty,
            unitPriceMinor: num(i.unitPriceMinor),
            lineTotalMinor: num(i.lineTotalMinor),
            substitutions: subs
              .filter((s) => s.orderItemId === i.id)
              .map((s) => ({ id: s.id, orderItemId: s.orderItemId, substituteVariantId: s.substituteVariantId, state: s.state, rule: s.rule, originalPriceMinor: num(s.originalPriceMinor), substitutePriceMinor: num(s.substitutePriceMinor), diffMinor: num(s.diffMinor) })),
          })),
        pod: pod ? { photoMediaId: pod.photoMediaId, recipientName: pod.recipientName, signedAt: pod.signedAt.toISOString() } : null,
      };
    }),
    events: evs.map((e) => ({ type: e.type, deliveryId: e.deliveryId, fromState: e.fromState, toState: e.toState, createdAt: e.createdAt.toISOString() })),
  };
}

// ---- advancing and cancelling --------------------------------------------------------------------------------------
/** Pro-rata refundable amount of one delivery: its items, its fee, less its share of the order discount. */
async function deliveryRefundable(db: DbExec, deliveryId: string): Promise<{ orderId: string; amount: bigint }> {
  const [d] = await db.select().from(deliveries).where(eq(deliveries.id, deliveryId)).limit(1);
  if (!d) throw new ApiError(404, "not_found", "Delivery not found");
  const [o] = await db.select().from(orders).where(eq(orders.id, d.orderId)).limit(1);
  const rows = await db.select({ deliveryId: orderItems.deliveryId, s: sql<string>`coalesce(sum(${orderItems.lineTotalMinor}), 0)::text` }).from(orderItems).where(eq(orderItems.orderId, d.orderId)).groupBy(orderItems.deliveryId);
  const items = BigInt(rows.find((r) => r.deliveryId === d.id)?.s ?? "0");
  const all = rows.reduce((s, r) => s + BigInt(r.s), 0n);
  // A package discount belongs to its own delivery; only the rest of the order discount is split pro-rata.
  const [ds] = await db.select({ s: sql<string>`coalesce(sum(${deliveries.discountMinor}), 0)::text` }).from(deliveries).where(eq(deliveries.orderId, d.orderId));
  const own = d.discountMinor ?? 0n;
  let rest = (o!.discountMinor ?? 0n) - BigInt(ds!.s);
  if (rest < 0n) rest = 0n;
  let disc = own + (all > 0n ? (rest * items) / all : 0n);
  if (disc > items) disc = items;
  const gross = items - disc + (d.deliveryFeeMinor ?? 0n);
  // Cancel refunds of this delivery (one per payment, keys `<paymentId>:cancel:<deliveryId>:<paymentId>`).
  const ownKey = sql`${refunds.idempotencyKey} like ${"%:cancel:" + d.id + ":%"}`;
  // Anything already refunded for this delivery (e.g. a substitution refund) is not refunded again.
  const [prior] = await db.select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.deliveryId, d.id), ne(refunds.state, "failed"), sql`not (${ownKey})`));
  const left = gross - BigInt(prior!.s);
  return { orderId: d.orderId, amount: left > 0n ? left : 0n };
}

/** Refunds a cancelled delivery to the original payment. No payment (never paid) means nothing to refund. */
const CANCEL_ALLOCATED = "delivery.cancel_refund_allocated";
const CANCEL_SHORT = "delivery.cancel_refund_short";

async function refundCancelled(db: Db, rails: Rails, deliveryId: string, actor: Principal | null, reason: string): Promise<bigint> {
  const { orderId, amount } = await deliveryRefundable(db, deliveryId);
  const mark = async (shortMinor: bigint) => {
    const [m] = await db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.action, CANCEL_ALLOCATED), eq(auditLog.entityId, deliveryId))).limit(1);
    if (m) return;
    await recordAudit(db, { actor, system: true, action: CANCEL_ALLOCATED, entityType: "delivery", entityId: deliveryId, after: { orderId, shortMinor: shortMinor.toString() } });
    // The order's payments had no room left for the whole cancel amount: a human must settle the rest.
    if (shortMinor > 0n) await recordAudit(db, { actor, system: true, action: CANCEL_SHORT, entityType: "delivery", entityId: deliveryId, after: { orderId, shortMinor: shortMinor.toString() } });
  };
  if (amount <= 0n) {
    await mark(0n);
    return 0n;
  }
  // Spread over every payment with room (card first, wallet last): a split-paid order goes back to each source.
  return refundAcrossPayments(db, rails, {
    orderId,
    amountMinor: amount,
    keyBase: `cancel:${deliveryId}`,
    reason,
    deliveryId,
    actor,
    // Marker: every payment's share has a refund row. Without it a cancelled delivery is re-driven (crash after the first refund).
    onAllocated: mark,
    onCreated: (tx, r, paymentId) => recordAudit(tx, { actor, action: "payment.refund", entityType: "payment", entityId: paymentId, after: { refundId: r.id, amountMinor: r.amountMinor.toString(), deliveryId, reason } }),
  });
}

export async function advanceDelivery(db: Db, rails: Rails, a: { deliveryId: string; to: Parameters<typeof transitionDelivery>[1]["to"]; actor: Principal | null; note?: string }): Promise<{ orderId: string; refundedMinor: bigint }> {
  const [cur] = await db.select().from(deliveries).where(eq(deliveries.id, a.deliveryId)).limit(1);
  if (!cur) throw new ApiError(404, "not_found", "Delivery not found");
  // A repeated cancel only completes the refund (same idempotency key); it is not an illegal transition.
  if (!(a.to === "cancelled" && cur.state === "cancelled")) {
    await db.transaction(async (tx) => {
      await transitionDelivery(tx, { deliveryId: a.deliveryId, to: a.to, actor: a.actor, note: a.note });
      if (a.to === "delivered") {
        await postRevenueRecognition(tx, a.deliveryId);
        // The referrer is paid once, when the referred buyer's first order arrives. Same transaction: all or nothing.
        await rewardReferralOnDelivery(tx, cur.orderId);
      }
    });
  }
  const refundedMinor = a.to === "cancelled" ? await refundCancelled(db, rails, a.deliveryId, a.actor, a.note ?? "delivery cancelled") : 0n;
  return { orderId: cur.orderId, refundedMinor };
}

const BUYER_CANCELLABLE = new Set(["scheduled", "to_place"]);

export async function cancelOrder(db: Db, rails: Rails, a: { orderId: string; actor: Principal; reason: string; buyer: boolean }): Promise<{ refundedMinor: bigint }> {
  const ids = await db.transaction(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, a.orderId)).for("update");
    if (!o) throw new ApiError(404, "not_found", "Order not found");
    if (["cancelled", "refunded", "expired"].includes(o.state)) return [];
    const ds = await tx.select().from(deliveries).where(and(eq(deliveries.orderId, o.id), ne(deliveries.state, "cancelled"))).orderBy(asc(deliveries.ref));
    if (a.buyer) {
      const late = ds.find((d) => !BUYER_CANCELLABLE.has(d.state));
      if (late) throw new ApiError(409, "not_cancellable", `Delivery ${late.ref} is already ${late.state}; contact support to change it`);
    }
    const cancelled: string[] = [];
    for (const d of ds) {
      if (d.state === "delivered") continue;
      await transitionDelivery(tx, { deliveryId: d.id, to: "cancelled", actor: a.actor, note: a.reason });
      cancelled.push(d.id);
    }
    if (o.state === "draft" || o.state === "awaiting_payment") {
      // Close open payment intents: a later capture on this order must not keep the buyer's money.
      await tx.update(paymentIntents).set({ state: "expired", updatedAt: new Date() }).where(and(eq(paymentIntents.orderId, o.id), inArray(paymentIntents.state, ["created", "pending"])));
      await tx.update(orders).set({ state: "cancelled", version: sql`${orders.version} + 1`, updatedAt: new Date() }).where(eq(orders.id, o.id));
      await tx.insert(orderEvents).values({ orderId: o.id, type: "order_state_changed", fromState: o.state, toState: "cancelled", actorId: a.actor.id, actorType: a.actor.type, data: { note: a.reason } });
      await recordAudit(tx, { actor: a.actor, action: "order.transition", entityType: "order", entityId: o.id, before: { state: o.state }, after: { state: "cancelled", reason: a.reason } });
    } else {
      await syncOrderState(tx, o.id, a.actor);
    }
    return cancelled;
  });
  // Idempotent retry: also pick up deliveries cancelled earlier whose refund never completed (e.g. the provider call threw).
  const owed = new Set([...ids, ...(await unrefundedCancelled(db, a.orderId, 0))]);
  let refunded = 0n;
  for (const id of owed) refunded += await refundCancelled(db, rails, id, a.actor, a.reason);
  return { refundedMinor: refunded };
}

/** Cancelled deliveries of paid orders without the `delivery.cancel_refund_allocated` marker (a refund row may exist for only some payments; re-driving reuses stored amounts). */
async function unrefundedCancelled(db: DbExec, orderId: string | null, olderThanMs: number, limit = 50): Promise<string[]> {
  const rows = await db
    .select({ id: deliveries.id })
    .from(deliveries)
    .innerJoin(orders, eq(orders.id, deliveries.orderId))
    .where(
      and(
        eq(deliveries.state, "cancelled"),
        orderId ? eq(deliveries.orderId, orderId) : undefined,
        olderThanMs > 0 ? sql`${deliveries.updatedAt} < ${new Date(Date.now() - olderThanMs)}` : undefined,
        sql`${orders.paidAt} is not null`,
        sql`exists (select 1 from payments p where p.order_id = ${deliveries.orderId})`,
        sql`not exists (select 1 from audit_log al where al.action = ${CANCEL_ALLOCATED} and al.entity_id = ${deliveries.id}::text)`,
      ),
    )
    .orderBy(asc(deliveries.updatedAt))
    .limit(limit);
  return rows.map((r) => r.id);
}

/** Cancelled deliveries whose cancel refund was declined: needs a human. */
async function declinedCancelRefunds(db: DbExec): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(deliveries)
    .where(and(eq(deliveries.state, "cancelled"), sql`exists (select 1 from refunds r where r.delivery_id = ${deliveries.id} and r.state = 'failed' and r.idempotency_key like '%:cancel:' || ${deliveries.id}::text || ':%')`));
  return r?.n ?? 0;
}

/** Cancelled deliveries whose payments had no room for the full cancel refund: needs a human. */
async function shortCancelRefunds(db: DbExec): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(distinct ${auditLog.entityId})::int` }).from(auditLog).where(eq(auditLog.action, CANCEL_SHORT));
  return r?.n ?? 0;
}

/** Cron sweep: refund cancelled deliveries of paid orders that never got their refund row. */
export async function reconcileCancelRefunds(db: Db, rails: Rails, opts: { olderThanMs?: number; log?: { warn: (o: object, m: string) => void } } = {}): Promise<{ checked: number; refunded: number; needsReview: number }> {
  const ids = await unrefundedCancelled(db, null, opts.olderThanMs ?? 10 * 60 * 1000);
  let refunded = 0;
  let needsReview = 0;
  for (const id of ids) {
    try {
      if ((await refundCancelled(db, rails, id, null, "delivery cancelled")) > 0n) refunded++;
    } catch (e) {
      needsReview++;
      opts.log?.warn({ deliveryId: id, err: (e as Error).message }, "orders: cancel refund still failing");
    }
  }
  return { checked: ids.length, refunded, needsReview: needsReview + (await declinedCancelRefunds(db)) + (await shortCancelRefunds(db)) };
}

/** The buyer's own unpaid order: reuses its open payment intent or starts one, and returns where to approve it. */
export async function payOrder(db: Db, rails: Rails, uid: string, id: string, rail?: RailName): Promise<PaymentStart> {
  const o = await ownOrder(db, uid, id);
  if (o.state !== "draft" && o.state !== "awaiting_payment") throw new ApiError(409, "order_not_payable", `Order is ${o.state}`);
  // A disabled country takes no new payments (an unpaid order must not slip through the kill switch).
  const [off] = await db.select({ c: deliveries.countryCode }).from(deliveries).innerJoin(countries, eq(countries.code, deliveries.countryCode)).where(and(eq(deliveries.orderId, o.id), eq(countries.enabled, false))).limit(1);
  if (off) throw new ApiError(409, "country_disabled", `Orders to ${off.c} are paused`);
  return startPayment(db, rails, o, rail);
}

/** Total of refunds that were not declined for an order. */
export async function refundedTotal(db: DbExec, orderId: string): Promise<bigint> {
  const [r] = await db.select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.orderId, orderId), ne(refunds.state, "failed")));
  return BigInt(r!.s);
}

export async function latestIntent(db: DbExec, orderId: string) {
  const [i] = await db.select().from(paymentIntents).where(eq(paymentIntents.orderId, orderId)).orderBy(desc(paymentIntents.createdAt)).limit(1);
  return i ?? null;
}

