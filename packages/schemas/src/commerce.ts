import { z } from "zod";

// ---- shared primitives ------------------------------------------------------
export const localeSchema = z.enum(["en", "sv", "fa", "tr"]);
export type Locale = z.infer<typeof localeSchema>;
/** Delivery countries (v1). */
export const countryCodeSchema = z.enum(["US", "CA", "SE", "AE", "TR", "IR"]);
export const currencySchema = z.string().length(3).regex(/^[A-Z]{3}$/);
/** Money is always integer minor units + currency. Never a float. */
export const minorSchema = z.number().int().nonnegative();
export const moneySchema = z.object({ amountMinor: minorSchema, currency: currencySchema });
export type MoneyDto = z.infer<typeof moneySchema>;
export const localizedSchema = z.record(localeSchema, z.string());
const uuid = z.string().uuid();
const iso = z.string().datetime();

// ---- enums (mirror packages/db) -----------------------------------------------
export const PRODUCT_STATUSES = ["draft", "published", "archived"] as const;
export const ORDER_STATES = [
  "draft",
  "awaiting_payment",
  "paid",
  "in_progress",
  "completed",
  "partially_refunded",
  "refunded",
  "expired",
  "cancelled",
] as const;
export const DELIVERY_STATES = [
  "scheduled",
  "to_place",
  "placed_with_vendor",
  "reconciled",
  "out_for_delivery",
  "delivered",
  "vendor_failed",
  "failed_attempt",
  "rescheduled",
  "cancelled",
] as const;
export const PAYMENT_RAILS = ["fake", "paypal", "crypto", "wallet"] as const;
export const PAYMENT_INTENT_STATES = ["created", "pending", "confirmed", "underpaid", "overpaid", "expired", "failed"] as const;
export const FULFILLMENT_STATES = ["open", "claimed", "placed", "reconciled", "closed"] as const;
export const SUBSTITUTION_RULES = ["best_match", "contact_me", "refund"] as const;

export const productStatusSchema = z.enum(PRODUCT_STATUSES);
export const orderStateSchema = z.enum(ORDER_STATES);
export const deliveryStateSchema = z.enum(DELIVERY_STATES);
export const paymentRailSchema = z.enum(PAYMENT_RAILS);
export const paymentIntentStateSchema = z.enum(PAYMENT_INTENT_STATES);
export const fulfillmentStateSchema = z.enum(FULFILLMENT_STATES);
export const substitutionRuleSchema = z.enum(SUBSTITUTION_RULES);

// ---- catalog ----------------------------------------------------------------------
export const categorySchema = z.object({
  id: uuid,
  parentId: uuid.nullable(),
  slug: z.string().min(1),
  name: localizedSchema,
  sort: z.number().int(),
});
export type Category = z.infer<typeof categorySchema>;

export const productTranslationSchema = z.object({
  locale: localeSchema,
  name: z.string().min(1),
  description: z.string().nullable(),
  approved: z.boolean(),
});

export const productSchema = z.object({
  id: uuid,
  slug: z.string().min(1),
  categoryId: uuid.nullable(),
  status: productStatusSchema,
  unit: z.string().min(1),
  perishable: z.boolean(),
  essential: z.boolean(),
  countries: z.array(countryCodeSchema),
  translations: z.array(productTranslationSchema),
});
export type Product = z.infer<typeof productSchema>;

export const productVariantSchema = z.object({
  id: uuid,
  productId: uuid,
  sku: z.string().min(1),
  name: localizedSchema,
  weightG: z.number().int().positive().nullable(),
  active: z.boolean(),
});
export type ProductVariant = z.infer<typeof productVariantSchema>;

export const priceSchema = z.object({ variantId: uuid, amountMinor: minorSchema, currency: currencySchema });
export const priceListSchema = z.object({
  id: uuid,
  name: z.string(),
  currency: currencySchema,
  countryCode: countryCodeSchema.nullable(),
  version: z.number().int(),
  status: productStatusSchema,
  publishedAt: iso.nullable(),
});

export const mediaSchema = z.object({
  id: uuid,
  path: z.string(),
  mime: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  variants: z.array(z.object({ name: z.string(), path: z.string(), width: z.number().int(), height: z.number().int(), format: z.string() })),
  alt: localizedSchema,
  productId: uuid.nullable(),
});
export type Media = z.infer<typeof mediaSchema>;

// ---- recipients and addresses -------------------------------------------------------
export const addressSchema = z.object({
  id: uuid,
  recipientId: uuid,
  countryCode: countryCodeSchema,
  /** Validated against countries.address_schema server-side. */
  fields: z.record(z.string(), z.string()),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  pinRequired: z.boolean(),
  confirmedAt: iso.nullable(),
});
export type Address = z.infer<typeof addressSchema>;

export const recipientSchema = z.object({
  id: uuid,
  name: z.string().min(1),
  phone: z.string().regex(/^\+[1-9]\d{6,14}$/).nullable(),
  countryCode: countryCodeSchema,
});
export type Recipient = z.infer<typeof recipientSchema>;

// ---- cart and orders ------------------------------------------------------------------
export const cartItemSchema = z.object({
  id: uuid,
  variantId: uuid,
  qty: z.number().int().positive(),
  substitutionRule: substitutionRuleSchema.nullable(),
});
export const cartDeliverySchema = z.object({
  id: uuid,
  recipientId: uuid.nullable(),
  addressId: uuid.nullable(),
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  windowId: uuid.nullable(),
  giftMessage: z.string().max(500).nullable(),
  substitutionRule: substitutionRuleSchema,
  items: z.array(cartItemSchema),
});
export const cartSchema = z.object({
  id: uuid,
  currency: currencySchema,
  version: z.number().int(),
  deliveries: z.array(cartDeliverySchema),
});
export type Cart = z.infer<typeof cartSchema>;

export const orderItemSchema = z.object({
  id: uuid,
  variantId: uuid,
  nameSnapshot: localizedSchema,
  unit: z.string(),
  qty: z.number().int().positive(),
  unitPriceMinor: minorSchema,
  lineTotalMinor: minorSchema,
  currency: currencySchema,
  priceListVersion: z.number().int().positive(),
  estCostIrrMinor: minorSchema.nullable(),
  fxRateRef: z.string().nullable(),
});
export const deliverySchema = z.object({
  id: uuid,
  ref: z.string(),
  state: deliveryStateSchema,
  countryCode: countryCodeSchema,
  deliveryDate: z.string(),
  items: z.array(orderItemSchema),
});
export const orderSchema = z.object({
  id: uuid,
  ref: z.string(),
  state: orderStateSchema,
  currency: currencySchema,
  subtotalMinor: minorSchema,
  deliveryFeeMinor: minorSchema,
  discountMinor: minorSchema,
  totalMinor: minorSchema,
  deliveries: z.array(deliverySchema),
  createdAt: iso,
});
export type Order = z.infer<typeof orderSchema>;

export const substitutionSchema = z.object({
  id: uuid,
  orderItemId: uuid,
  substituteVariantId: uuid,
  state: z.enum(["proposed", "accepted", "rejected", "applied"]),
  rule: substitutionRuleSchema,
  diffMinor: z.number().int(),
  currency: currencySchema,
});

// ---- payments ---------------------------------------------------------------------------
export const paymentIntentSchema = z.object({
  id: uuid,
  orderId: uuid,
  rail: paymentRailSchema,
  state: paymentIntentStateSchema,
  amountMinor: minorSchema.positive(),
  currency: currencySchema,
  providerId: z.string().nullable(),
  idempotencyKey: z.string().min(8),
});
export type PaymentIntent = z.infer<typeof paymentIntentSchema>;

export const refundSchema = z.object({
  id: uuid,
  orderId: uuid,
  paymentId: uuid,
  state: z.enum(["pending", "succeeded", "failed"]),
  amountMinor: minorSchema.positive(),
  currency: currencySchema,
  reason: z.string().min(1),
});

// ---- ledger -----------------------------------------------------------------------------
export const journalLineInputSchema = z
  .object({
    accountCode: z.string(),
    debitMinor: minorSchema,
    creditMinor: minorSchema,
    currency: currencySchema,
  })
  .refine((l) => l.debitMinor > 0 !== l.creditMinor > 0, "exactly one of debit/credit must be positive");
/** A posting must balance per currency (mirrors the DB deferred constraint). */
export const journalEntryInputSchema = z
  .object({
    postingKey: z.string().min(1),
    sourceType: z.string(),
    sourceId: z.string(),
    memo: z.string().optional(),
    lines: z.array(journalLineInputSchema).min(2),
  })
  .refine((e) => {
    const net = new Map<string, number>();
    for (const l of e.lines) net.set(l.currency, (net.get(l.currency) ?? 0) + l.debitMinor - l.creditMinor);
    return [...net.values()].every((v) => v === 0);
  }, "entry is not balanced");
export type JournalEntryInput = z.infer<typeof journalEntryInputSchema>;

// ---- fulfillment, POD, notifications -------------------------------------------------------
export const fulfillmentTaskSchema = z.object({
  id: uuid,
  deliveryId: uuid,
  state: fulfillmentStateSchema,
  vendorId: uuid.nullable(),
  attempt: z.number().int().positive(),
  deadlineAt: iso.nullable(),
});
export const proofOfDeliverySchema = z.object({
  id: uuid,
  deliveryId: uuid,
  photoMediaId: uuid,
  recipientName: z.string().nullable(),
  signedAt: iso,
});
export const notificationOutboxSchema = z.object({
  id: uuid,
  channel: z.enum(["email", "sms"]),
  template: z.string(),
  toAddress: z.string(),
  locale: localeSchema,
  payload: z.record(z.string(), z.unknown()),
  status: z.enum(["pending", "sent", "failed"]),
});

// ---- settings -----------------------------------------------------------------------------
export const freeDeliveryThresholdSchema = moneySchema;
// The Iran kill switch is countries.enabled for IR, not a setting.
