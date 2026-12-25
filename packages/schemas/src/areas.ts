import { z } from "zod";
import { countryCodeSchema } from "./commerce.js";
import { defineRoute } from "./route.js";
import { deliveryDaySchema, deliveryWindowDtoSchema, deliveryWindowSchema } from "./recipients.js";

const uuid = z.string().uuid();
const localized = z.record(z.string(), z.string());

/** GeoJSON Polygon or MultiPolygon ([lng, lat] positions). */
const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z.array(position).min(4);
export const polygonSchema = z.union([
  z.object({ type: z.literal("Polygon"), coordinates: z.array(ring).min(1) }),
  z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(ring).min(1)).min(1) }),
]);

export const serviceAreaSchema = z.object({
  id: uuid,
  countryCode: countryCodeSchema,
  slug: z.string(),
  name: localized,
  polygon: polygonSchema.nullable(),
  timezone: z.string(),
  active: z.boolean(),
  deliveryDays: z.array(deliveryDaySchema),
  deliveryWindows: z.array(deliveryWindowDtoSchema),
});
export type ServiceAreaDto = z.infer<typeof serviceAreaSchema>;

export const listServiceAreasRoute = defineRoute({
  name: "list_service_areas",
  method: "GET",
  path: "/v1/admin/service-areas",
  input: z.object({ countryCode: countryCodeSchema.optional() }),
  output: z.object({ areas: z.array(serviceAreaSchema) }),
  scope: "areas:read",
});

export const createServiceAreaRoute = defineRoute({
  name: "create_service_area",
  method: "POST",
  path: "/v1/admin/service-areas",
  input: z.object({
    countryCode: countryCodeSchema,
    slug: z.string().regex(/^[a-z0-9-]{2,60}$/),
    name: localized,
    polygon: polygonSchema.nullish(),
    timezone: z.string().min(1).default("UTC"),
    active: z.boolean().default(true),
  }),
  output: serviceAreaSchema,
  scope: "areas:write",
});

export const updateServiceAreaRoute = defineRoute({
  name: "update_service_area",
  method: "PATCH",
  path: "/v1/admin/service-areas/:id",
  input: z.object({
    id: uuid,
    name: localized.optional(),
    polygon: polygonSchema.nullish(),
    /** Required when polygon is null: removing the polygon makes the area serve the whole country. */
    wholeCountry: z.boolean().optional(),
    timezone: z.string().min(1).optional(),
    active: z.boolean().optional(),
  }),
  output: serviceAreaSchema,
  scope: "areas:write",
});

export const setDeliveryDaysRoute = defineRoute({
  name: "set_delivery_days",
  method: "PUT",
  path: "/v1/admin/service-areas/:id/delivery-days",
  input: z.object({ id: uuid, days: z.array(deliveryDaySchema).max(7) }),
  output: serviceAreaSchema,
  scope: "areas:write",
});

export const setDeliveryWindowsRoute = defineRoute({
  name: "set_delivery_windows",
  method: "PUT",
  path: "/v1/admin/service-areas/:id/delivery-windows",
  input: z.object({ id: uuid, windows: z.array(deliveryWindowSchema).max(20) }),
  output: serviceAreaSchema,
  scope: "areas:write",
});

// ---- country switch (admin only: countries:write is not in the ops role) ----------------
/** One-way emergency switch for agents: turns a country OFF (checkout stops, confirm links are voided). Naturally idempotent: disabling a disabled country is a no-op with no audit row. Turning it back on stays human (countries:write). */
export const disableCountryRoute = defineRoute({
  name: "disable_country",
  method: "POST",
  path: "/v1/admin/countries/:code/disable",
  input: z.object({
    code: countryCodeSchema,
    /** Recorded in the audit log. */
    reason: z.string().trim().min(3).max(500),
  }),
  output: z.object({ code: z.string(), enabled: z.boolean() }),
  scope: "countries:disable",
});

export const setCountryEnabledRoute = defineRoute({
  name: "set_country_enabled",
  method: "PATCH",
  path: "/v1/admin/countries/:code",
  input: z.object({
    code: countryCodeSchema,
    enabled: z.boolean(),
    /** Recorded in the audit log. */
    reason: z.string().trim().min(3).max(500),
  }),
  output: z.object({ code: z.string(), enabled: z.boolean() }),
  scope: "countries:write",
});
