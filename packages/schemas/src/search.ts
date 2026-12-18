import { z } from "zod";
import { defineRoute } from "./index.js";
import { countryCodeSchema, localeSchema } from "./commerce.js";
import { publicProductSchema } from "./catalog.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const idempotencyKey = z.string().min(8).max(128);

// ---- public search -----------------------------------------------------------------------------------
export const searchProductsRoute = defineRoute({
  name: "search_products",
  method: "GET",
  path: "/v1/catalog/search",
  input: z.object({
    q: z.string().trim().min(1).max(100),
    country: countryCodeSchema,
    locale: localeSchema.default("en"),
    limit: z.coerce.number().int().min(1).max(50).default(24),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({
    products: z.array(publicProductSchema),
    total: z.number().int(),
    /** Popular searches to offer when nothing matched. */
    suggestions: z.array(z.string()),
  }),
  scope: "public",
});

export const popularSearchesRoute = defineRoute({
  name: "popular_searches",
  method: "GET",
  path: "/v1/catalog/search/popular",
  input: z.object({ country: countryCodeSchema, limit: z.coerce.number().int().min(1).max(20).default(8) }),
  output: z.object({ queries: z.array(z.string()) }),
  scope: "public",
});

// ---- request a product ---------------------------------------------------------------------------------
export const PRODUCT_REQUEST_STATUSES = ["open", "done", "declined"] as const;
export const productRequestStatusSchema = z.enum(PRODUCT_REQUEST_STATUSES);

export const productRequestSchema = z.object({
  id: uuid,
  countryCode: z.string(),
  locale: z.string(),
  text: z.string(),
  details: z.string().nullable(),
  contact: z.string().nullable(),
  userId: uuid.nullable(),
  status: productRequestStatusSchema,
  createdAt: iso,
  resolvedAt: iso.nullable(),
});
export type ProductRequestDto = z.infer<typeof productRequestSchema>;

export const createProductRequestRoute = defineRoute({
  name: "request_product",
  method: "POST",
  path: "/v1/catalog/product-requests",
  input: z.object({
    text: z.string().trim().min(2).max(200),
    details: z.string().trim().max(1000).optional(),
    contact: z.string().trim().max(200).optional(),
    country: countryCodeSchema,
    locale: localeSchema.default("en"),
    idempotencyKey,
  }),
  output: z.object({ id: uuid, replayed: z.boolean() }),
  scope: "public",
});

export const listProductRequestsRoute = defineRoute({
  name: "list_product_requests",
  method: "GET",
  path: "/v1/admin/product-requests",
  input: z.object({
    status: productRequestStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({ requests: z.array(productRequestSchema), total: z.number().int() }),
  scope: "catalog:read",
});

export const updateProductRequestRoute = defineRoute({
  name: "update_product_request",
  method: "PATCH",
  path: "/v1/admin/product-requests/:id",
  input: z.object({ id: uuid, status: productRequestStatusSchema }),
  output: productRequestSchema,
  scope: "catalog:write",
});

// ---- synonyms (staff) ------------------------------------------------------------------------------------
export const searchSynonymSchema = z.object({
  id: uuid,
  term: z.string(),
  alias: z.string(),
  kind: z.enum(["synonym", "transliteration"]),
  createdAt: iso,
});
export type SearchSynonym = z.infer<typeof searchSynonymSchema>;

export const listSearchSynonymsRoute = defineRoute({
  name: "list_search_synonyms",
  method: "GET",
  path: "/v1/admin/search-synonyms",
  input: z.object({ q: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }),
  output: z.object({ synonyms: z.array(searchSynonymSchema) }),
  scope: "catalog:read",
});

export const createSearchSynonymRoute = defineRoute({
  name: "create_search_synonym",
  method: "POST",
  path: "/v1/admin/search-synonyms",
  input: z.object({
    term: z.string().trim().min(1).max(100),
    alias: z.string().trim().min(1).max(100),
    kind: z.enum(["synonym", "transliteration"]).default("synonym"),
  }),
  output: searchSynonymSchema,
  scope: "catalog:write",
});

export const deleteSearchSynonymRoute = defineRoute({
  name: "delete_search_synonym",
  method: "DELETE",
  path: "/v1/admin/search-synonyms/:id",
  input: z.object({ id: uuid }),
  output: z.object({ id: uuid, deleted: z.literal(true) }),
  scope: "catalog:write",
});
