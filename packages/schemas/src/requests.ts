import { z } from "zod";
import { defineRoute } from "./index.js";
import { localeSchema } from "./commerce.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const idempotencyKey = z.string().min(8).max(128);
const E164 = /^\+[1-9]\d{6,14}$/;

export const REQUEST_STATUSES = ["new", "reviewing", "added", "declined"] as const;
export const requestStatusSchema = z.enum(REQUEST_STATUSES);
export const REQUEST_SOURCES = ["landing", "search", "chatbot", "contact", "app"] as const;
export const requestSourceSchema = z.enum(REQUEST_SOURCES);
export const REQUEST_KINDS = ["product", "contact"] as const;
export const requestKindSchema = z.enum(REQUEST_KINDS);

/** Public forms are tiny; anything bigger is abuse. */
export const REQUESTS_BODY_MAX_BYTES = 8 * 1024;
/** Per client IP, shared by both public forms. */
export const REQUESTS_RATE_MAX = 10;
export const REQUESTS_RATE_WINDOW_MS = 10 * 60_000;

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
/** Where the buyer is: regions NA/EU/AE/TR/SE (everything ships to Iran). Legacy country codes stay valid for stored rows. */
export const requestCountrySchema = z.enum(["NA", "EU", "AE", "TR", "SE", "US", "CA", "IR"]);
const countryCodeSchema = requestCountrySchema;
const optText = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const optEmail = z.preprocess(blank, z.string().trim().email().max(200).optional());
const optWhatsapp = z.preprocess(blank, z.string().trim().regex(E164, "WhatsApp must be in E.164 format, e.g. +46701234567").optional());
/** Honeypot: real users never see this field. A non-empty value gets a fake success and nothing is stored. */
const honeypot = z.string().max(500).optional();

export const productRequestRowSchema = z.object({
  id: uuid,
  kind: requestKindSchema,
  productName: z.string(),
  details: z.string().nullable(),
  quantity: z.string().nullable(),
  country: z.string().nullable(),
  locale: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  whatsapp: z.string().nullable(),
  contact: z.string().nullable(),
  source: requestSourceSchema,
  query: z.string().nullable(),
  userId: uuid.nullable(),
  status: requestStatusSchema,
  note: z.string().nullable(),
  linkedProductId: uuid.nullable(),
  createdAt: iso,
  updatedAt: iso,
  resolvedAt: iso.nullable(),
});
export type ProductRequestRow = z.infer<typeof productRequestRowSchema>;

export const createProductRequestRoute = defineRoute({
  name: "create_product_request",
  method: "POST",
  path: "/v1/product-requests",
  input: z.object({
    productName: z.string().trim().min(1).max(200),
    details: optText(1000),
    quantity: optText(100),
    country: countryCodeSchema,
    locale: localeSchema,
    name: optText(100),
    email: optEmail,
    whatsapp: optWhatsapp,
    /** Free-text contact that is neither an email nor an E.164 number (local phone, handle). Erased with the other contact fields. */
    contact: optText(200),
    source: requestSourceSchema,
    query: optText(200),
    website: honeypot,
    idempotencyKey,
  }),
  output: z.object({ id: uuid }),
  scope: "public",
});

export const createContactMessageRoute = defineRoute({
  name: "create_contact_message",
  method: "POST",
  path: "/v1/contact",
  input: z
    .object({
      name: optText(100),
      email: optEmail,
      whatsapp: optWhatsapp,
      message: z.string().trim().min(1).max(2000),
      locale: localeSchema,
      country: countryCodeSchema.optional(),
      source: requestSourceSchema.default("contact"),
      website: honeypot,
      idempotencyKey,
    })
    .refine((v) => Boolean(v.email || v.whatsapp), { message: "Give an email or a WhatsApp number so we can reply", path: ["email"] }),
  output: z.object({ id: uuid }),
  scope: "public",
});

const range = { from: iso.optional(), to: iso.optional() };

export const listProductRequestsRoute = defineRoute({
  name: "list_product_requests",
  method: "GET",
  path: "/v1/admin/product-requests",
  input: z.object({
    status: requestStatusSchema.optional(),
    country: countryCodeSchema.optional(),
    source: requestSourceSchema.optional(),
    kind: requestKindSchema.default("product"),
    ...range,
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({ requests: z.array(productRequestRowSchema), total: z.number().int() }),
  scope: "requests:read",
});

export const productRequestSummaryRoute = defineRoute({
  name: "product_request_summary",
  method: "GET",
  path: "/v1/admin/product-requests/summary",
  input: z.object({ ...range, status: requestStatusSchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  output: z.object({
    items: z.array(z.object({ name: z.string(), sample: z.string(), count: z.number().int(), countries: z.array(z.string()), lastSeen: iso })),
    totalRequests: z.number().int(),
  }),
  scope: "requests:read",
});

export const updateProductRequestRoute = defineRoute({
  name: "update_product_request",
  method: "POST",
  path: "/v1/admin/product-requests/:id",
  input: z.object({
    id: uuid,
    status: requestStatusSchema,
    note: z.string().trim().max(1000).optional(),
    linkedProductId: uuid.nullable().optional(),
    idempotencyKey: idempotencyKey.optional(),
  }),
  output: productRequestRowSchema,
  scope: "requests:write",
});
