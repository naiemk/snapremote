import { z } from "zod";
import { countryCodeSchema, currencySchema, deliveryStateSchema, fulfillmentStateSchema, orderStateSchema, paymentRailSchema, paymentIntentStateSchema, substitutionRuleSchema } from "./commerce.js";
import { regionSchema } from "./regions.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const minor = z.number().int().nonnegative();
const signedMinor = z.number().int();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
const page = { limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) };

// ---- delivery state machine (shared by API and UIs) ----------------------------------------------
/**
 * The explicit transition table. Stage names used by ops map onto the stored states:
 * pending_payment = scheduled, paid = to_place, claimed = to_place with an active claim (fulfilment task),
 * placed = placed_with_vendor. Anything not listed here is a 409 illegal_transition.
 */
export const DELIVERY_TRANSITIONS = {
  scheduled: ["to_place", "cancelled"],
  to_place: ["placed_with_vendor", "cancelled"],
  placed_with_vendor: ["reconciled", "out_for_delivery", "vendor_failed", "cancelled"],
  reconciled: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered", "failed_attempt"],
  vendor_failed: ["to_place", "cancelled"],
  failed_attempt: ["rescheduled", "cancelled"],
  rescheduled: ["out_for_delivery", "cancelled"],
  delivered: [],
  cancelled: [],
} as const satisfies Record<z.infer<typeof deliveryStateSchema>, readonly z.infer<typeof deliveryStateSchema>[]>;
export const canTransition = (from: z.infer<typeof deliveryStateSchema>, to: z.infer<typeof deliveryStateSchema>): boolean =>
  (DELIVERY_TRANSITIONS[from] as readonly string[]).includes(to);

// ---- cart ---------------------------------------------------------------------------------------
export const cartLineDtoSchema = z.object({
  id: uuid,
  variantId: uuid,
  sku: z.string(),
  /** Localized product name and variant name (by locale; clients fall back to en, then the sku). */
  productName: z.record(z.string(), z.string()),
  variantName: z.record(z.string(), z.string()),
  qty: z.number().int().positive(),
  /** Null when the variant has no published price for the delivery country (checkout refuses it). */
  unitPriceMinor: minor.nullable(),
  lineTotalMinor: minor.nullable(),
  substitutionRule: substitutionRuleSchema.nullable(),
  note: z.string().nullable(),
});
export const GIFT_MESSAGE_MAX = 300;
export const GIFT_CARDS = ["classic", "floral", "minimal", "festive"] as const;
export const giftCardSchema = z.enum(GIFT_CARDS);
export type GiftCard = z.infer<typeof giftCardSchema>;
/** Strips control characters (keeping newlines), normalises line breaks and trims; the buyer's text is data, never markup. */
export function sanitizeGiftMessage(v: string): string {
  // eslint-disable-next-line no-control-regex
  return v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").trim();
}
export const giftMessageInput = z.string().transform(sanitizeGiftMessage).pipe(z.string().max(GIFT_MESSAGE_MAX)).transform((v) => (v === "" ? null : v));

export const cartDeliveryDtoSchema = z.object({
  id: uuid,
  recipientId: uuid.nullable(),
  addressId: uuid.nullable(),
  countryCode: z.string().nullable(),
  deliveryDate: date.nullable(),
  windowId: uuid.nullable(),
  asap: z.boolean(),
  giftMessage: z.string().nullable(),
  giftCard: giftCardSchema.nullable(),
  hidePrices: z.boolean(),
  substitutionRule: substitutionRuleSchema,
  items: z.array(cartLineDtoSchema),
  /** The package on this delivery (its weekly version resolves from the delivery date at checkout). */
  package: z
    .object({ planId: uuid, slug: z.string(), name: z.record(z.string(), z.string()), priceMinor: minor.nullable(), retailMinor: minor.nullable(), items: z.array(z.object({ variantId: uuid, qty: z.number().int().positive(), kind: z.enum(["core", "flexible"]) })) })
    .nullable(),
  /** Net of the package discount. */
  subtotalMinor: minor,
});
export const cartDtoSchema = z.object({
  id: uuid.nullable(),
  version: z.number().int(),
  currency: currencySchema,
  /** The shop country prices come from until a delivery address is chosen; null for an empty or legacy cart. */
  countryCode: countryCodeSchema.nullable(),
  /** The buyer region the basket was started in (NA/EU/AE/TR/SE); null when unknown. */
  region: regionSchema.nullable(),
  deliveries: z.array(cartDeliveryDtoSchema),
  subtotalMinor: minor,
});
export type CartDto = z.infer<typeof cartDtoSchema>;

/** Recipient, address and date are chosen later, at checkout; `countryCode` (the shop country) prices the cart until then. */
const deliveryFields = {
  recipientId: uuid.optional(),
  addressId: uuid.optional(),
  deliveryDate: date.optional(),
  countryCode: countryCodeSchema.optional(),
  region: regionSchema.optional(),
  windowId: uuid.nullable().optional(),
  /** As soon as possible: the earliest orderable date, no fixed window. Clears any chosen date and window. */
  asap: z.boolean().optional(),
  giftMessage: giftMessageInput.nullable().optional(),
  giftCard: giftCardSchema.nullable().optional(),
  hidePrices: z.boolean().optional(),
  substitutionRule: substitutionRuleSchema.optional(),
};

export const getCartRoute = defineRoute({ name: "get_cart", method: "GET", path: "/v1/cart", input: z.object({}), output: cartDtoSchema, scope: "self" });
export const addCartDeliveryRoute = defineRoute({
  name: "add_cart_delivery",
  method: "POST",
  path: "/v1/cart/deliveries",
  input: z.object(deliveryFields),
  output: cartDtoSchema,
  scope: "self",
});
export const setCartCountryRoute = defineRoute({
  name: "set_cart_country",
  method: "PUT",
  path: "/v1/cart/country",
  input: z.object({ countryCode: countryCodeSchema, region: regionSchema.optional() }),
  output: cartDtoSchema,
  scope: "self",
});
export const updateCartDeliveryRoute = defineRoute({
  name: "update_cart_delivery",
  method: "PATCH",
  path: "/v1/cart/deliveries/:id",
  input: z.object({ id: uuid, recipientId: uuid.optional(), addressId: uuid.optional(), deliveryDate: date.optional(), windowId: uuid.nullable().optional(), asap: z.boolean().optional(), giftMessage: giftMessageInput.nullable().optional(), giftCard: giftCardSchema.nullable().optional(), hidePrices: z.boolean().optional(), substitutionRule: substitutionRuleSchema.optional() }),
  output: cartDtoSchema,
  scope: "self",
});
export const removeCartDeliveryRoute = defineRoute({ name: "remove_cart_delivery", method: "DELETE", path: "/v1/cart/deliveries/:id", input: z.object({ id: uuid }), output: cartDtoSchema, scope: "self" });
export const addCartItemRoute = defineRoute({
  name: "add_cart_item",
  method: "POST",
  path: "/v1/cart/deliveries/:id/items",
  input: z.object({ id: uuid, variantId: uuid, qty: z.number().int().min(1).max(99), substitutionRule: substitutionRuleSchema.nullable().optional(), note: z.string().max(300).nullable().optional() }),
  output: cartDtoSchema,
  scope: "self",
});
export const updateCartItemRoute = defineRoute({
  name: "update_cart_item",
  method: "PATCH",
  path: "/v1/cart/items/:id",
  input: z.object({ id: uuid, qty: z.number().int().min(1).max(99).optional(), substitutionRule: substitutionRuleSchema.nullable().optional(), note: z.string().max(300).nullable().optional() }),
  output: cartDtoSchema,
  scope: "self",
});
export const removeCartItemRoute = defineRoute({ name: "remove_cart_item", method: "DELETE", path: "/v1/cart/items/:id", input: z.object({ id: uuid }), output: cartDtoSchema, scope: "self" });

// ---- checkout quote -------------------------------------------------------------------------------
export const quoteLineSchema = z.object({
  variantId: uuid,
  sku: z.string(),
  qty: z.number().int().positive(),
  unitPriceMinor: minor,
  lineTotalMinor: minor,
  priceListId: uuid,
  priceListVersion: z.number().int(),
  /** Set when the line is part of the delivery's package. */
  packageVersionId: uuid.nullable().optional(),
});
export const quoteDeliverySchema = z.object({
  cartDeliveryId: uuid,
  recipientName: z.string(),
  countryCode: z.string(),
  deliveryDate: date,
  windowId: uuid.nullable(),
  /** Buyer asked for the earliest possible delivery (deliveryDate is the earliest date now). */
  asap: z.boolean().optional(),
  lines: z.array(quoteLineSchema),
  /** Package on this delivery: its price is the lines' retail total minus packageDiscountMinor. */
  packagePlanId: uuid.nullable().optional(),
  packageVersionId: uuid.nullable().optional(),
  packageDiscountMinor: minor.optional(),
  /** Retail total of all lines, before the package discount. */
  subtotalMinor: minor,
  deliveryFeeMinor: minor,
  /** Read-only display: the normal fee that was waived because the basket reached the free-delivery threshold (0 otherwise). Not part of the total. */
  deliveryFeeWaivedMinor: minor.optional(),
  freeDelivery: z.boolean(),
  /** How much more this delivery needs to qualify for free delivery; 0 once free, null if the country has no threshold. */
  amountToFreeDeliveryMinor: minor.nullable(),
});
export const quoteSchema = z.object({
  quoteId: uuid,
  expiresAt: iso,
  currency: currencySchema,
  deliveries: z.array(quoteDeliverySchema),
  subtotalMinor: minor,
  deliveryFeeMinor: minor,
  /** Read-only display: delivery fees waived across deliveries (shown as a "Delivery discount" line; the total already excludes them). */
  deliveryFeeWaivedMinor: minor.optional(),
  discountMinor: minor,
  totalMinor: minor,
  priceListVersions: z.array(z.object({ priceListId: uuid, version: z.number().int() })),
  /** Null until FX rates exist (prices are charged in USD at launch). */
  fxRateId: z.string().nullable(),
  /** Plain statements the checkout shows verbatim; nothing here is marketing. */
  terms: z.array(z.string()),
});
export type QuoteDto = z.infer<typeof quoteSchema>;

export const quoteCheckoutRoute = defineRoute({ name: "quote_checkout", method: "POST", path: "/v1/checkout/quote", input: z.object({}), output: quoteSchema, scope: "self" });

// ---- orders ---------------------------------------------------------------------------------------
export const substitutionDtoSchema = z.object({
  id: uuid,
  orderItemId: uuid,
  substituteVariantId: uuid,
  state: z.enum(["proposed", "accepted", "rejected", "applied"]),
  rule: substitutionRuleSchema,
  originalPriceMinor: minor,
  substitutePriceMinor: minor,
  diffMinor: signedMinor,
});
export const orderItemDtoSchema = z.object({
  id: uuid,
  variantId: uuid,
  name: z.record(z.string(), z.string()),
  unit: z.string(),
  qty: z.number().int(),
  unitPriceMinor: minor,
  lineTotalMinor: minor,
  substitutions: z.array(substitutionDtoSchema),
});
export const orderDeliverySchema = z.object({
  id: uuid,
  ref: z.string(),
  state: deliveryStateSchema,
  recipientId: uuid.nullable(),
  recipientName: z.string().nullable(),
  /** When the recipient confirmed the address (from the order-time snapshot); null if it was not confirmed at order time. */
  addressConfirmedAt: iso.nullable(),
  /** True when the live address was confirmed or edited after the order was created (the snapshot may be stale). */
  addressChangedAfterOrder: z.boolean(),
  countryCode: z.string(),
  deliveryDate: date,
  windowId: uuid.nullable(),
  /** The buyer asked for delivery as soon as possible; ops see ASAP. */
  asap: z.boolean(),
  deliveryFeeMinor: minor,
  giftMessage: z.string().nullable(),
  giftCard: giftCardSchema.nullable(),
  hidePrices: z.boolean(),
  substitutionRule: substitutionRuleSchema,
  items: z.array(orderItemDtoSchema),
  pod: z.object({ photoMediaId: uuid, recipientName: z.string().nullable(), signedAt: iso }).nullable(),
});
export const orderEventDtoSchema = z.object({ type: z.string(), deliveryId: uuid.nullable(), fromState: z.string().nullable(), toState: z.string().nullable(), createdAt: iso });
export const orderDtoSchema = z.object({
  id: uuid,
  ref: z.string(),
  userId: uuid,
  state: orderStateSchema,
  currency: currencySchema,
  subtotalMinor: minor,
  deliveryFeeMinor: minor,
  discountMinor: minor,
  totalMinor: minor,
  placedAt: iso.nullable(),
  paidAt: iso.nullable(),
  createdAt: iso,
  /** True while the order waits on a routine compliance check. A flag only: screening details never reach the buyer. */
  complianceHold: z.boolean(),
  /** Where this order's emails go (guest checkout, or the account email by default). Null on older orders: the account email. */
  receiptEmail: z.string().nullable(),
  deliveries: z.array(orderDeliverySchema),
  events: z.array(orderEventDtoSchema),
});
export type OrderDto = z.infer<typeof orderDtoSchema>;
export const orderSummarySchema = orderDtoSchema.omit({ deliveries: true, events: true });

export const paymentStartSchema = z.object({
  intentId: uuid,
  rail: paymentRailSchema,
  state: paymentIntentStateSchema,
  amountMinor: minor,
  /** Where the buyer approves the payment (rails that redirect). */
  approvalUrl: z.string().nullable(),
});

export const createOrderRoute = defineRoute({
  name: "create_order",
  method: "POST",
  path: "/v1/orders",
  input: z.object({
    quoteId: uuid,
    idempotencyKey: z.string().min(8).max(100),
    rail: paymentRailSchema.optional(),
    /** Email for the receipt and order updates. Required for a guest session; a signed-in buyer defaults to the account email. */
    receiptEmail: z.string().trim().toLowerCase().email().max(254).optional(),
    /** The buyer's name. Required for a guest session (it is screened against sanctions lists); ignored for a signed-in buyer. */
    buyerName: z.string().trim().min(2).max(100).optional(),
  }),
  output: z.object({ order: orderDtoSchema, payment: paymentStartSchema, replayed: z.boolean() }),
  scope: "self",
});
export const captureOrderPaymentRoute = defineRoute({
  name: "capture_order_payment",
  method: "POST",
  path: "/v1/orders/:id/capture",
  input: z.object({ id: uuid }),
  output: z.object({ order: orderDtoSchema, pending: z.boolean() }),
  scope: "self",
});
/** Starts (or reuses) the payment for the buyer's own unpaid order and returns where to approve it. */
export const payOrderRoute = defineRoute({
  name: "pay_order",
  method: "POST",
  path: "/v1/orders/:id/pay",
  input: z.object({ id: uuid, idempotencyKey: z.string().min(8).max(100).optional(), rail: paymentRailSchema.optional() }),
  output: z.object({ order: orderDtoSchema, payment: paymentStartSchema }),
  scope: "self",
});
export const listOrdersRoute = defineRoute({
  name: "list_orders",
  method: "GET",
  path: "/v1/orders",
  input: z.object({ ...page }),
  output: z.object({ orders: z.array(orderSummarySchema) }),
  scope: "self",
});
export const getOrderRoute = defineRoute({ name: "get_order", method: "GET", path: "/v1/orders/:id", input: z.object({ id: uuid }), output: orderDtoSchema, scope: "self" });
export const cancelOrderRoute = defineRoute({
  name: "cancel_order",
  method: "POST",
  path: "/v1/orders/:id/cancel",
  input: z.object({ id: uuid, reason: z.string().min(1).max(300).default("buyer cancelled") }),
  output: z.object({ order: orderDtoSchema, refundedMinor: minor }),
  scope: "self",
});
export const createTrackingLinkRoute = defineRoute({
  name: "create_tracking_link",
  method: "POST",
  path: "/v1/deliveries/:id/tracking-link",
  input: z.object({ id: uuid }),
  output: z.object({ token: z.string(), path: z.string() }),
  scope: "self",
});

// ---- ops / fulfilment --------------------------------------------------------------------------------
export const queueItemSchema = z.object({
  deliveryId: uuid,
  deliveryRef: z.string(),
  orderId: uuid,
  orderRef: z.string(),
  state: deliveryStateSchema,
  taskId: uuid.nullable(),
  taskState: fulfillmentStateSchema.nullable(),
  claimedBy: uuid.nullable(),
  countryCode: z.string(),
  serviceAreaId: uuid.nullable(),
  deliveryDate: date,
  /** ASAP delivery: ops see a badge and the earliest date. */
  asap: z.boolean(),
  deadlineAt: iso.nullable(),
  itemCount: z.number().int(),
});
export const listFulfillmentQueueRoute = defineRoute({
  name: "list_fulfillment_queue",
  method: "GET",
  path: "/v1/fulfillment/queue",
  input: z.object({ taskState: fulfillmentStateSchema.optional(), countryCode: countryCodeSchema.optional(), serviceAreaId: uuid.optional(), ...page }),
  output: z.object({ queue: z.array(queueItemSchema) }),
  scope: "fulfillment:read",
});
export const claimDeliveryRoute = defineRoute({
  name: "claim_delivery",
  method: "POST",
  path: "/v1/fulfillment/deliveries/:id/claim",
  input: z.object({ id: uuid }),
  output: queueItemSchema,
  scope: "fulfillment:write",
});
export const releaseDeliveryRoute = defineRoute({
  name: "release_delivery",
  method: "POST",
  path: "/v1/fulfillment/deliveries/:id/release",
  input: z.object({ id: uuid }),
  output: queueItemSchema,
  scope: "fulfillment:write",
});
export const ADVANCE_TARGETS = ["placed_with_vendor", "reconciled", "out_for_delivery", "delivered", "vendor_failed", "failed_attempt", "rescheduled", "to_place", "cancelled"] as const;
export const advanceDeliveryRoute = defineRoute({
  name: "advance_delivery",
  method: "POST",
  path: "/v1/fulfillment/deliveries/:id/advance",
  input: z.object({ id: uuid, to: z.enum(ADVANCE_TARGETS), note: z.string().max(500).optional() }),
  output: z.object({ delivery: orderDeliverySchema, orderState: orderStateSchema, refundedMinor: minor }),
  scope: "fulfillment:write",
});
export const attachPodRoute = defineRoute({
  name: "attach_pod",
  method: "POST",
  path: "/v1/fulfillment/deliveries/:id/pod",
  input: z.object({ id: uuid, photoMediaId: uuid, recipientName: z.string().max(200).optional(), signedAt: iso.optional() }),
  output: orderDeliverySchema,
  scope: "fulfillment:write",
});
export const issueTrackingTokenRoute = defineRoute({
  name: "issue_tracking_token",
  method: "POST",
  path: "/v1/fulfillment/deliveries/:id/tracking-token",
  input: z.object({ id: uuid }),
  output: z.object({ token: z.string(), path: z.string() }),
  scope: "fulfillment:write",
});
export const recordSubstitutionRoute = defineRoute({
  name: "record_substitution",
  method: "POST",
  path: "/v1/fulfillment/order-items/:id/substitution",
  input: z.object({ id: uuid, substituteVariantId: uuid }),
  output: substitutionDtoSchema,
  scope: "fulfillment:write",
});
export const listOpsOrdersRoute = defineRoute({
  name: "list_ops_orders",
  method: "GET",
  path: "/v1/ops/orders",
  input: z.object({
    state: orderStateSchema.optional(),
    userId: uuid.optional(),
    /** Buyer search: part of the email or name (case-insensitive). */
    buyer: z.string().min(2).max(100).optional(),
    /** Orders with a delivery on or after / on or before this date. */
    deliveryFrom: date.optional(),
    deliveryTo: date.optional(),
    serviceAreaId: uuid.optional(),
    /** open: has an unresolved care issue; none: has none. */
    issue: z.enum(["open", "none"]).optional(),
    ...page,
  }),
  output: z.object({ orders: z.array(orderSummarySchema) }),
  scope: "orders:read",
});
/** Buyer and recipient contact details. Masked (m***@d***.com, ***1234, no street) unless the principal holds customers:read. */
export const opsOrderContactSchema = z.object({
  masked: z.boolean(),
  buyer: z.object({ id: uuid, name: z.string().nullable(), email: z.string() }),
  deliveries: z.array(z.object({ deliveryId: uuid, recipientName: z.string().nullable(), phone: z.string().nullable(), street: z.string().nullable() })),
});
export const orderNoteSchema = z.object({ id: uuid, orderId: uuid, body: z.string(), authorType: z.string(), authorId: z.string().nullable(), createdAt: iso });
export const opsOrderDtoSchema = orderDtoSchema.extend({ contact: opsOrderContactSchema, notes: z.array(orderNoteSchema) });
export const getOpsOrderRoute = defineRoute({ name: "get_ops_order", method: "GET", path: "/v1/ops/orders/:id", input: z.object({ id: uuid }), output: opsOrderDtoSchema, scope: "orders:read" });
export const addOrderNoteRoute = defineRoute({
  name: "add_order_note",
  method: "POST",
  path: "/v1/ops/orders/:id/notes",
  input: z.object({ id: uuid, body: z.string().min(1).max(2000), idempotencyKey: z.string().min(8).max(128) }),
  output: orderNoteSchema,
  scope: "orders:write",
});
export const opsCancelOrderRoute = defineRoute({
  name: "ops_cancel_order",
  method: "POST",
  path: "/v1/ops/orders/:id/cancel",
  input: z.object({ id: uuid, reason: z.string().min(1).max(300) }),
  output: z.object({ order: orderDtoSchema, refundedMinor: minor }),
  scope: "orders:write",
});

// ---- admin: delivery pricing (per country) ---------------------------------------------------------------
export const deliveryPricingSchema = z.object({
  countryCode: countryCodeSchema,
  feeMinor: minor,
  /** A delivery whose items total at least this is free to deliver. Null = never free. */
  freeAboveMinor: minor.nullable(),
  /** Currency of both amounts (USD for existing entries; Iran is EUR). */
  currency: z.string().regex(/^[A-Z]{3}$/),
  isDefault: z.boolean(),
});
export const getDeliveryPricingRoute = defineRoute({
  name: "get_delivery_pricing",
  method: "GET",
  path: "/v1/admin/delivery-pricing",
  input: z.object({}),
  output: z.object({ pricing: z.array(deliveryPricingSchema) }),
  scope: "countries:read",
});
export const setDeliveryPricingRoute = defineRoute({
  name: "set_delivery_pricing",
  method: "PUT",
  path: "/v1/admin/delivery-pricing/:countryCode",
  input: z.object({ countryCode: countryCodeSchema, feeMinor: minor, freeAboveMinor: minor.nullable(), currency: z.string().regex(/^[A-Z]{3}$/).optional() }),
  output: deliveryPricingSchema,
  scope: "countries:write",
});

// ---- public tracking -----------------------------------------------------------------------------------
export const TRACKING_STATUSES = ["preparing", "on_the_way", "delivered", "delayed", "cancelled"] as const;
export const trackingSchema = z.object({
  recipientFirstName: z.string(),
  status: z.enum(TRACKING_STATUSES),
  deliveryDate: date,
  deliveredAt: iso.nullable(),
});
export const getTrackingRoute = defineRoute({ name: "get_tracking", method: "GET", path: "/v1/tracking/:token", input: z.object({ token: z.string().min(16).max(100) }), output: trackingSchema, scope: "public" });

// ---- unpaid-order expiry ---------------------------------------------------------------------------------------
export const orderExpirySettingsSchema = z.object({ unpaidOrderTtlHours: z.number().int().min(1).max(24 * 90) });
export type OrderExpirySettings = z.infer<typeof orderExpirySettingsSchema>;

export const getOrderExpirySettingsRoute = defineRoute({
  name: "get_order_expiry_settings",
  method: "GET",
  path: "/v1/admin/orders/expiry-settings",
  input: z.object({}),
  output: orderExpirySettingsSchema,
  scope: "orders:read",
});
export const updateOrderExpirySettingsRoute = defineRoute({
  name: "update_order_expiry_settings",
  method: "PUT",
  path: "/v1/admin/orders/expiry-settings",
  input: orderExpirySettingsSchema.extend({ reason: z.string().trim().min(3).max(500) }),
  output: orderExpirySettingsSchema,
  scope: "countries:write",
});
export const runOrderExpirySweepRoute = defineRoute({
  name: "run_order_expiry_sweep",
  method: "POST",
  path: "/v1/admin/orders/expiry-sweep",
  input: z.object({}),
  output: z.object({ expired: z.number().int().nonnegative(), ttlHours: z.number().int() }),
  scope: "orders:write",
});
