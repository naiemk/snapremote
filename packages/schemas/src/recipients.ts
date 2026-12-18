import { z } from "zod";
import { addIssues, normalisePhone, pinSchema, validateAddress } from "./addresses.js";
import { defineRoute } from "./route.js";
import { countryCodeSchema } from "./commerce.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();

// ---- shapes -------------------------------------------------------------------
export const addressFieldsSchema = z.record(z.string(), z.string());

const addressBody = {
  countryCode: countryCodeSchema,
  fields: addressFieldsSchema,
  ...pinSchema,
};

/** Create input: fields are validated against the country's form. */
export const addressInputSchema = z.object(addressBody).superRefine((v, ctx) => {
  const r = validateAddress(v.countryCode, v.fields, { lat: v.lat, lng: v.lng, accuracyM: v.pinAccuracyM });
  if (!r.ok) addIssues(ctx, r.issues);
});

export const serviceAreaSummarySchema = z.object({ id: uuid, slug: z.string(), name: z.record(z.string(), z.string()), countryCode: z.string() });
export const deliveryDaySchema = z.object({
  weekday: z.number().int().min(0).max(6),
  cutoffTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  leadDays: z.number().int().min(0).max(60),
  active: z.boolean(),
});
export const deliveryWindowSchema = z.object({
  label: z.string().min(1).max(60),
  startsAt: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  endsAt: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  active: z.boolean(),
});
/** Output shape: a stored window with its id (needed as `windowId` when adding a delivery). */
export const deliveryWindowDtoSchema = deliveryWindowSchema.extend({ id: uuid });
export type DeliveryWindowDto = z.infer<typeof deliveryWindowDtoSchema>;

export const serviceCheckSchema = z.object({
  served: z.boolean(),
  /** Why not served: no_pin (the address has no pin and no country-wide area), outside_areas, or null. */
  reason: z.enum(["no_pin", "outside_areas"]).nullable(),
  area: serviceAreaSummarySchema.nullable(),
  deliveryDays: z.array(deliveryDaySchema),
  deliveryWindows: z.array(deliveryWindowDtoSchema),
  /** Delivery dates (YYYY-MM-DD) the area accepts now, next 28 days, honouring timezone, cutoff and lead time. */
  orderableDates: z.array(z.string()),
});
export type ServiceCheck = z.infer<typeof serviceCheckSchema>;

export const addressDtoSchema = z.object({
  id: uuid,
  recipientId: uuid,
  countryCode: countryCodeSchema,
  fields: addressFieldsSchema,
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  pinAccuracyM: z.number().int().nullable(),
  pinRequired: z.boolean(),
  confirmedAt: iso.nullable(),
  serviceAreaId: uuid.nullable(),
  createdAt: iso,
});
export type AddressDto = z.infer<typeof addressDtoSchema>;

export const recipientDtoSchema = z.object({
  id: uuid,
  name: z.string(),
  phone: z.string().nullable(),
  countryCode: countryCodeSchema,
  addresses: z.array(addressDtoSchema),
  createdAt: iso,
});
export type RecipientDto = z.infer<typeof recipientDtoSchema>;

const phoneField = z.string().min(3).max(32);
const recipientBody = z.object({
  name: z.string().trim().min(1).max(120),
  phone: phoneField.nullish(),
  countryCode: countryCodeSchema,
});
const checkPhone = (v: { phone?: string | null; countryCode?: z.infer<typeof countryCodeSchema> }, ctx: z.RefinementCtx) => {
  if (v.phone && v.countryCode && !normalisePhone(v.phone, v.countryCode)) {
    ctx.addIssue({ code: "custom", path: ["phone"], message: "Invalid phone number" });
  }
};

// ---- buyer routes (own data only; scope "self", user principals) ------------------
export const listRecipientsRoute = defineRoute({
  name: "list_recipients",
  method: "GET",
  path: "/v1/recipients",
  input: z.object({}),
  output: z.object({
    recipients: z.array(recipientDtoSchema),
    /** Recipients hidden because their country is switched off. */
    unavailableCount: z.number().int(),
  }),
  scope: "self",
});

export const createRecipientRoute = defineRoute({
  name: "create_recipient",
  method: "POST",
  path: "/v1/recipients",
  input: recipientBody.superRefine(checkPhone),
  output: recipientDtoSchema,
  scope: "self",
});

export const getRecipientRoute = defineRoute({
  name: "get_recipient",
  method: "GET",
  path: "/v1/recipients/:id",
  input: z.object({ id: uuid }),
  output: recipientDtoSchema,
  scope: "self",
});

export const updateRecipientRoute = defineRoute({
  name: "update_recipient",
  method: "PATCH",
  path: "/v1/recipients/:id",
  input: z.object({ id: uuid, name: recipientBody.shape.name.optional(), phone: phoneField.nullish() }),
  output: recipientDtoSchema,
  scope: "self",
});

export const deleteRecipientRoute = defineRoute({
  name: "delete_recipient",
  method: "DELETE",
  path: "/v1/recipients/:id",
  input: z.object({ id: uuid }),
  output: z.object({ id: uuid, archived: z.literal(true) }),
  scope: "self",
});

export const createAddressRoute = defineRoute({
  name: "create_address",
  method: "POST",
  path: "/v1/recipients/:id/addresses",
  input: z.object({ id: uuid, ...addressBody }).superRefine((v, ctx) => {
    const r = validateAddress(v.countryCode, v.fields, { lat: v.lat, lng: v.lng, accuracyM: v.pinAccuracyM });
    if (!r.ok) addIssues(ctx, r.issues);
  }),
  output: addressDtoSchema.extend({ serviceCheck: serviceCheckSchema }),
  scope: "self",
});

export const updateAddressRoute = defineRoute({
  name: "update_address",
  method: "PATCH",
  path: "/v1/addresses/:id",
  input: z.object({ id: uuid, fields: addressFieldsSchema, ...pinSchema }),
  output: addressDtoSchema.extend({ serviceCheck: serviceCheckSchema }),
  scope: "self",
});

export const deleteAddressRoute = defineRoute({
  name: "delete_address",
  method: "DELETE",
  path: "/v1/addresses/:id",
  input: z.object({ id: uuid }),
  output: z.object({ id: uuid, archived: z.literal(true) }),
  scope: "self",
});

export const checkAddressServiceAreaRoute = defineRoute({
  name: "check_address_service_area",
  method: "GET",
  path: "/v1/addresses/:id/service-area",
  input: z.object({ id: uuid }),
  output: serviceCheckSchema,
  scope: "self",
});

export const createConfirmLinkRoute = defineRoute({
  name: "create_address_confirm_link",
  method: "POST",
  path: "/v1/addresses/:id/confirm-link",
  input: z.object({ id: uuid }),
  output: z.object({
    /** Shown once. Only its sha256 hash is stored. */
    token: z.string(),
    path: z.string(),
    expiresAt: iso,
  }),
  scope: "self",
});

// ---- public confirm-by-link ---------------------------------------------------------
export const confirmPageSchema = z.object({
  /** First name only. */
  recipientName: z.string(),
  countryCode: countryCodeSchema,
  fields: addressFieldsSchema,
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  mapPin: z.enum(["none", "recommended", "required"]),
  expiresAt: iso,
});

export const getConfirmRoute = defineRoute({
  name: "get_address_confirmation",
  // POST with the token in the body so it never appears in request-line logs.
  method: "POST",
  path: "/v1/confirm/lookup",
  input: z.object({ token: z.string().min(16).max(128) }),
  output: confirmPageSchema,
  scope: "public",
});

export const submitConfirmRoute = defineRoute({
  name: "submit_address_confirmation",
  method: "POST",
  path: "/v1/confirm",
  input: z.object({
    token: z.string().min(16).max(128),
    /** Omit to confirm the address as it is; give fields (and pin) to correct it. */
    fields: addressFieldsSchema.optional(),
    ...pinSchema,
  }),
  output: z.object({ confirmed: z.literal(true), addressId: uuid, corrected: z.boolean() }),
  scope: "public",
});
