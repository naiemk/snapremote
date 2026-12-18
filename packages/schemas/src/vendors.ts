import { z } from "zod";
import { countryCodeSchema, deliveryStateSchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** IRR has no minor unit below the rial; amounts fit a JSON number (< 2^53). */
/** Capped so a huge amount is a 422, not an overflow: 200 lines at the cap still fit a safe integer and a bigint ledger. */
const irr = z.number().int().nonnegative().max(10_000_000_000_000);
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const VENDOR_CHANNELS = ["whatsapp", "telegram", "phone", "app", "other"] as const;
export const vendorChannelSchema = z.enum(VENDOR_CHANNELS);
export const VENDOR_KINDS = ["store", "app", "bakery", "butcher", "other"] as const;

export const vendorSchema = z.object({
  id: uuid,
  name: z.string(),
  kind: z.string(),
  countryCode: countryCodeSchema,
  notes: z.string().nullable(),
  active: z.boolean(),
  contactName: z.string().nullable(),
  contactHandle: z.string().nullable(),
  channel: vendorChannelSchema,
  /** Service area slugs covered; empty means the whole country. */
  areaSlugs: z.array(z.string()),
  deliveryFeeIrrMinor: irr.nullable(),
  /** 0..100, higher is better. */
  reliabilityScore: z.number().int().min(0).max(100),
  createdAt: iso,
});
export type VendorDto = z.infer<typeof vendorSchema>;

const vendorFields = {
  name: z.string().trim().min(1).max(200),
  kind: z.enum(VENDOR_KINDS),
  countryCode: countryCodeSchema,
  notes: z.string().max(2000).nullish(),
  active: z.boolean(),
  contactName: z.string().max(200).nullish(),
  contactHandle: z.string().max(200).nullish(),
  channel: vendorChannelSchema,
  areaSlugs: z.array(z.string().regex(/^[a-z0-9-]{2,60}$/)).max(100),
  deliveryFeeIrrMinor: irr.nullish(),
  reliabilityScore: z.number().int().min(0).max(100),
};

export const listVendorsRoute = defineRoute({
  name: "list_vendors",
  method: "GET",
  path: "/v1/admin/vendors",
  input: z.object({ countryCode: countryCodeSchema.optional(), activeOnly: z.coerce.boolean().optional() }),
  output: z.object({ vendors: z.array(vendorSchema) }),
  scope: "vendors:read",
});
export const createVendorRoute = defineRoute({
  name: "create_vendor",
  method: "POST",
  path: "/v1/admin/vendors",
  input: z.object({ ...vendorFields, kind: vendorFields.kind.default("store"), active: vendorFields.active.default(true), channel: vendorFields.channel.default("phone"), areaSlugs: vendorFields.areaSlugs.default([]), reliabilityScore: vendorFields.reliabilityScore.default(50) }),
  output: vendorSchema,
  scope: "vendors:write",
});
export const updateVendorRoute = defineRoute({
  name: "update_vendor",
  method: "PATCH",
  path: "/v1/admin/vendors/:id",
  input: z.object({ id: uuid }).extend(z.object(vendorFields).partial().shape),
  output: vendorSchema,
  scope: "vendors:write",
});

/** Deliberately thin: id, name and score only (no contacts, fees or reliability detail) so fulfillment:read cannot leak vendor data. */
export const vendorSuggestionSchema = z.object({ id: uuid, name: z.string(), score: z.number().int() });
export const suggestVendorRoute = defineRoute({
  name: "suggest_vendor",
  method: "GET",
  path: "/v1/fulfillment/deliveries/:id/suggested-vendors",
  input: z.object({ id: uuid }),
  output: z.object({ suggestions: z.array(vendorSuggestionSchema) }),
  scope: "fulfillment:read",
});

export const vendorMessageSchema = z.object({
  /** Persian, copy-ready: always Persian regardless of the UI language. */
  text: z.string(),
  language: z.literal("fa"),
  expectedCostIrrMinor: irr.nullable(),
  itemCount: z.number().int(),
});
export const draftVendorMessageRoute = defineRoute({
  name: "draft_vendor_message",
  method: "GET",
  path: "/v1/fulfillment/deliveries/:id/vendor-message",
  input: z.object({ id: uuid }),
  output: vendorMessageSchema,
  scope: "fulfillment:read",
});

export const fulfillmentAttemptSchema = z.object({
  id: uuid,
  deliveryId: uuid,
  vendorId: uuid,
  vendorName: z.string(),
  attemptNo: z.number().int(),
  expectedCostIrrMinor: irr.nullable(),
  vendorRef: z.string().nullable(),
  messageText: z.string(),
  createdAt: iso,
});
export type FulfillmentAttemptDto = z.infer<typeof fulfillmentAttemptSchema>;

export const placeWithVendorRoute = defineRoute({
  name: "place_with_vendor",
  method: "POST",
  path: "/v1/fulfillment/deliveries/:id/place",
  input: z.object({ id: uuid, vendorId: uuid, vendorRef: z.string().trim().max(200).optional(), idempotencyKey }),
  output: z.object({ attempt: fulfillmentAttemptSchema, deliveryState: deliveryStateSchema, replayed: z.boolean() }),
  scope: "fulfillment:write",
});
export const listFulfillmentAttemptsRoute = defineRoute({
  name: "list_fulfillment_attempts",
  method: "GET",
  path: "/v1/fulfillment/deliveries/:id/attempts",
  input: z.object({ id: uuid }),
  output: z.object({ attempts: z.array(fulfillmentAttemptSchema) }),
  scope: "fulfillment:read",
});

export const receiptLineInputSchema = z.object({
  orderItemId: uuid.optional(),
  description: z.string().trim().min(1).max(300),
  qty: z.number().int().min(1).max(10_000),
  weightGrams: z.number().int().min(1).max(10_000_000).optional(),
  costIrrMinor: irr,
});
export const receiptSchema = z.object({
  id: uuid,
  deliveryId: uuid,
  vendorId: uuid.nullable(),
  mediaId: uuid,
  lines: z.array(receiptLineInputSchema.extend({ id: uuid })),
  productsIrrMinor: irr,
  vendorFeeIrrMinor: irr,
  estimatedIrrMinor: irr.nullable(),
  /** (actual products - estimate) / estimate in basis points; null without an estimate. Positive is an overrun. */
  overrunBps: z.number().int().nullable(),
  fxIrrPerMajor: z.number().int().positive(),
  currency: z.string(),
  cogsProductsMinor: z.number().int().nonnegative(),
  cogsFeeMinor: z.number().int().nonnegative(),
  createdAt: iso,
});
export type ReceiptDto = z.infer<typeof receiptSchema>;

export const captureReceiptRoute = defineRoute({
  name: "capture_receipt",
  method: "POST",
  path: "/v1/fulfillment/deliveries/:id/receipt",
  input: z.object({
    id: uuid,
    /** Photo uploaded through the media endpoint. */
    mediaId: uuid,
    lines: z.array(receiptLineInputSchema).min(1).max(200),
    vendorFeeIrrMinor: irr.default(0),
    /** IRR per 1 major unit of the order currency, used to convert the cost for the ledger. */
    fxIrrPerMajor: z.number().int().positive().max(1_000_000_000),
    idempotencyKey,
  }),
  output: z.object({ receipt: receiptSchema, deliveryState: deliveryStateSchema, replayed: z.boolean() }),
  scope: "fulfillment:write",
});
export const getReceiptRoute = defineRoute({
  name: "get_receipt",
  method: "GET",
  path: "/v1/fulfillment/deliveries/:id/receipt",
  input: z.object({ id: uuid }),
  output: z.object({ receipt: receiptSchema.nullable() }),
  scope: "fulfillment:read",
});
