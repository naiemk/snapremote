import { z } from "zod";
import { defineRoute } from "./index.js";
import { countryCodeSchema, currencySchema, localeSchema, minorSchema, productStatusSchema } from "./commerce.js";
import { regionSchema } from "./regions.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const slugSchema = z.string().min(1).max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lowercase letters, digits and dashes");
/** Per-locale text. Partial: a locale may be missing (draft). */
export const localizedTextSchema = z.partialRecord(localeSchema, z.string().max(200));

export const MEDIA_SIZES = [320, 640, 1280] as const;
export type MediaSize = (typeof MEDIA_SIZES)[number];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// ---- models -------------------------------------------------------------------------------
export const catalogCategorySchema = z.object({
  id: uuid,
  parentId: uuid.nullable(),
  slug: z.string(),
  name: localizedTextSchema,
  sort: z.number().int(),
  archived: z.boolean(),
});
export type CatalogCategory = z.infer<typeof catalogCategorySchema>;

export const translationInputSchema = z.object({
  locale: localeSchema,
  name: z.string().min(1).max(200),
  description: z.string().max(5000).nullish(),
  /** Staff-entered text is approved by default; set false for machine drafts. */
  approved: z.boolean().default(true),
});
export const translationSchema = z.object({
  locale: localeSchema,
  name: z.string(),
  description: z.string().nullable(),
  approved: z.boolean(),
});

export const mediaImageSchema = z.object({
  id: uuid,
  alt: localizedTextSchema,
  sort: z.number().int(),
  /** Relative API paths per width, e.g. {"320": "/v1/media/<id>/320"}. */
  urls: z.record(z.string(), z.string()),
});
export type MediaImage = z.infer<typeof mediaImageSchema>;

export const priceEntrySchema = z.object({ priceListId: uuid, amountMinor: minorSchema, compareAtMinor: minorSchema.nullable().optional(), currency: currencySchema });

export const variantSchema = z.object({
  id: uuid,
  productId: uuid,
  sku: z.string(),
  name: localizedTextSchema,
  weightG: z.number().int().nullable(),
  active: z.boolean(),
  prices: z.array(priceEntrySchema),
});
export type Variant = z.infer<typeof variantSchema>;

export const adminProductSchema = z.object({
  id: uuid,
  slug: z.string(),
  categoryId: uuid.nullable(),
  status: productStatusSchema,
  unit: z.string(),
  perishable: z.boolean(),
  essential: z.boolean(),
  /** Compliance: cannot be bought at checkout. Changed via set_product_restricted. */
  restricted: z.boolean(),
  version: z.number().int(),
  translations: z.array(translationSchema),
  /** Countries where the product is available. */
  countries: z.array(countryCodeSchema),
  variants: z.array(variantSchema),
  images: z.array(mediaImageSchema),
  createdAt: iso,
  updatedAt: iso,
});
export type AdminProduct = z.infer<typeof adminProductSchema>;

export const adminProductSummarySchema = z.object({
  id: uuid,
  slug: z.string(),
  categoryId: uuid.nullable(),
  status: productStatusSchema,
  restricted: z.boolean(),
  names: localizedTextSchema,
  countries: z.array(countryCodeSchema),
  variantCount: z.number().int(),
  imageCount: z.number().int(),
  thumb: mediaImageSchema.nullable(),
  /** Lowest price across variants and price lists, for the table. */
  priceFrom: z.object({ amountMinor: minorSchema, currency: currencySchema }).nullable(),
  updatedAt: iso,
});

export const priceListAdminSchema = z.object({
  id: uuid,
  name: z.string(),
  currency: currencySchema,
  countryCode: countryCodeSchema.nullable(),
  version: z.number().int(),
  status: z.enum(["draft", "published", "archived"]),
});

// public shapes
export const publicVariantSchema = z.object({
  id: uuid,
  sku: z.string(),
  name: z.string().nullable(),
  weightG: z.number().int().nullable(),
  price: z.object({ amountMinor: minorSchema, currency: currencySchema }),
  /** Struck-through "was" price, when the variant is on offer. */
  compareAt: z.object({ amountMinor: minorSchema, currency: currencySchema }).nullable().optional(),
});
export const publicProductSchema = z.object({
  id: uuid,
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  locale: localeSchema,
  unit: z.string(),
  perishable: z.boolean(),
  category: z.object({ id: uuid, slug: z.string(), name: z.string() }).nullable(),
  images: z.array(mediaImageSchema),
  variants: z.array(publicVariantSchema),
  priceFrom: z.object({ amountMinor: minorSchema, currency: currencySchema }),
  /** Was-price of the cheapest variant and the best whole-percent saving across variants; null when not on offer. */
  compareAtFrom: z.object({ amountMinor: minorSchema, currency: currencySchema }).nullable().optional(),
  discountPct: z.number().int().min(1).max(99).nullable().optional(),
});
export type PublicProduct = z.infer<typeof publicProductSchema>;
export const publicCategorySchema = z.object({
  id: uuid,
  parentId: uuid.nullable(),
  slug: z.string(),
  name: z.string(),
  sort: z.number().int(),
  productCount: z.number().int(),
});
export type PublicCategory = z.infer<typeof publicCategorySchema>;

// ---- categories (staff) ------------------------------------------------------------------------
export const listCategoriesRoute = defineRoute({
  name: "list_categories",
  method: "GET",
  path: "/v1/admin/categories",
  input: z.object({}),
  output: z.object({ categories: z.array(catalogCategorySchema) }),
  scope: "catalog:read",
});
export const createCategoryRoute = defineRoute({
  name: "create_category",
  method: "POST",
  path: "/v1/admin/categories",
  input: z.object({ slug: slugSchema, parentId: uuid.nullish(), name: localizedTextSchema, sort: z.number().int().default(0) }),
  output: catalogCategorySchema,
  scope: "catalog:write",
});
export const updateCategoryRoute = defineRoute({
  name: "update_category",
  method: "PATCH",
  path: "/v1/admin/categories/:id",
  input: z.object({
    id: uuid,
    slug: slugSchema.optional(),
    parentId: uuid.nullish(),
    name: localizedTextSchema.optional(),
    sort: z.number().int().optional(),
  }),
  output: catalogCategorySchema,
  scope: "catalog:write",
});
export const deleteCategoryRoute = defineRoute({
  name: "archive_category",
  method: "DELETE",
  path: "/v1/admin/categories/:id",
  input: z.object({ id: uuid }),
  output: catalogCategorySchema,
  scope: "catalog:write",
});

// ---- products (staff) -----------------------------------------------------------------------------
export const listAdminProductsRoute = defineRoute({
  name: "list_products",
  method: "GET",
  path: "/v1/admin/products",
  input: z.object({
    q: z.string().max(100).optional(),
    status: productStatusSchema.optional(),
    categoryId: uuid.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({ products: z.array(adminProductSummarySchema), total: z.number().int() }),
  scope: "catalog:read",
});
export const getAdminProductRoute = defineRoute({
  name: "get_product",
  method: "GET",
  path: "/v1/admin/products/:id",
  input: z.object({ id: uuid }),
  output: adminProductSchema,
  scope: "catalog:read",
});
const variantInputSchema = z.object({
  sku: z.string().min(1).max(64),
  name: localizedTextSchema.default({}),
  weightG: z.number().int().positive().nullish(),
  active: z.boolean().default(true),
});
export const createProductRoute = defineRoute({
  name: "create_product",
  method: "POST",
  path: "/v1/admin/products",
  input: z.object({
    slug: slugSchema,
    categoryId: uuid.nullish(),
    unit: z.string().min(1).max(20).default("pcs"),
    perishable: z.boolean().default(false),
    essential: z.boolean().default(false),
    translations: z.array(translationInputSchema).default([]),
    countries: z.array(countryCodeSchema).default([]),
    variants: z.array(variantInputSchema).default([]),
  }),
  output: adminProductSchema,
  scope: "catalog:write",
});
export const updateProductRoute = defineRoute({
  name: "update_product",
  method: "PATCH",
  path: "/v1/admin/products/:id",
  input: z.object({
    id: uuid,
    /** Optimistic lock: when given it must equal the stored version. */
    version: z.number().int().optional(),
    slug: slugSchema.optional(),
    categoryId: uuid.nullish(),
    unit: z.string().min(1).max(20).optional(),
    perishable: z.boolean().optional(),
    essential: z.boolean().optional(),
    /** Upserted per locale. */
    translations: z.array(translationInputSchema).optional(),
    /** Replaces the availability list. */
    countries: z.array(countryCodeSchema).optional(),
  }),
  output: adminProductSchema,
  scope: "catalog:write",
});
export const archiveProductRoute = defineRoute({
  name: "archive_product",
  method: "DELETE",
  path: "/v1/admin/products/:id",
  input: z.object({ id: uuid }),
  output: adminProductSchema,
  scope: "catalog:write",
});
export const publishProductRoute = defineRoute({
  name: "publish_product",
  method: "POST",
  path: "/v1/admin/products/:id/publish",
  input: z.object({ id: uuid }),
  output: adminProductSchema,
  scope: "catalog:write",
});
export const unpublishProductRoute = defineRoute({
  name: "unpublish_product",
  method: "POST",
  path: "/v1/admin/products/:id/unpublish",
  input: z.object({ id: uuid }),
  output: adminProductSchema,
  scope: "catalog:write",
});

// ---- agent tools: find / edit by name, bulk prices ------------------------------------------------------
export const findVariantSchema = z.object({
  id: uuid,
  sku: z.string(),
  label: localizedTextSchema,
  weightGrams: z.number().int().nullable(),
  price: z.object({ priceListId: uuid, amountMinor: minorSchema, currency: currencySchema }).nullable(),
});
export const findProductSchema = z.object({
  id: uuid,
  slug: z.string(),
  status: productStatusSchema,
  category: z.string().nullable(),
  name: localizedTextSchema,
  unit: z.string(),
  variants: z.array(findVariantSchema),
});
export type FindProduct = z.infer<typeof findProductSchema>;

export const findProductsRoute = defineRoute({
  name: "find_products",
  method: "GET",
  path: "/v1/admin/catalog/find",
  input: z.object({
    /** Case-insensitive match on any locale of the product name, the product slug, a variant SKU or a variant label. */
    q: z.string().min(1).max(100),
    /** Category slug. */
    category: z.string().max(120).optional(),
    /** Resolves the price list the shop uses for that country; without it only global (country-less) lists are used. */
    country: countryCodeSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
  output: z.object({ products: z.array(findProductSchema) }),
  scope: "catalog:read",
});

export const editCatalogItemRoute = defineRoute({
  name: "edit_catalog_item",
  method: "POST",
  path: "/v1/admin/catalog/edit",
  input: z
    .object({
      /** Identify the product by exactly one of id, slug or exact name (any locale, case-insensitive). 409 if the name is ambiguous. */
      id: uuid.optional(),
      slug: z.string().max(120).optional(),
      name: z.string().min(1).max(200).optional(),
      patch: z
        .object({
          /** Per-locale; locales not given are kept. */
          name: localizedTextSchema.optional(),
          description: localizedTextSchema.optional(),
          unit: z.string().min(1).max(20).optional(),
          /** Edit existing variants. Identify each by id, currentSku or currentLabel; `sku` and `label` are the new values. */
          variants: z
            .array(
              z
                .object({
                  id: uuid.optional(),
                  currentSku: z.string().max(64).optional(),
                  currentLabel: z.string().max(200).optional(),
                  label: localizedTextSchema.optional(),
                  weightGrams: z.number().int().positive().optional(),
                  sku: z.string().min(1).max(64).optional(),
                })
                .refine((v) => [v.id, v.currentSku, v.currentLabel].filter((x) => x !== undefined).length === 1, "give exactly one of id, currentSku, currentLabel"),
            )
            .max(50)
            .optional(),
          addVariants: z
            .array(z.object({ label: localizedTextSchema, weightGrams: z.number().int().positive().optional(), sku: z.string().min(1).max(64).optional() }))
            .max(20)
            .optional(),
        })
        .default({}),
    })
    .refine((v) => [v.id, v.slug, v.name].filter((x) => x !== undefined).length === 1, "give exactly one of id, slug, name"),
  output: findProductSchema,
  scope: "catalog:write",
});

export const bulkPriceItemSchema = z
  .object({
    variantId: uuid.optional(),
    sku: z.string().max(64).optional(),
    productSlug: z.string().max(120).optional(),
    /** With productSlug: the variant label (any locale). Required when the product has more than one variant. */
    variantLabel: z.string().max(200).optional(),
    amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    currency: currencySchema,
  })
  .refine((v) => [v.variantId, v.sku, v.productSlug].filter((x) => x !== undefined).length === 1, "give exactly one of variantId, sku, productSlug");
export const setPricesBulkRoute = defineRoute({
  name: "set_prices_bulk",
  method: "POST",
  path: "/v1/admin/catalog/prices-bulk",
  input: z
    .object({
      priceListId: uuid.optional(),
      /**
       * Used when priceListId is absent. With target "draft" (the default) a write goes to the newest DRAFT list of exactly this country
       * (404 if none: create_price_list first). With target "live" it goes to the published list the shop uses for this country, which must
       * be that country's own list (409 for a global list: pass its priceListId instead). A dry run previews the published list.
       */
      country: countryCodeSchema.optional(),
      /** "live" changes the prices shoppers see right now (needs pricing:publish); "draft" (default) stages them for publish_price_list. */
      target: z.enum(["draft", "live"]).default("draft"),
      dryRun: z.boolean().default(false),
      items: z.array(bulkPriceItemSchema).min(1).max(500),
    })
    .refine((v) => v.priceListId !== undefined || v.country !== undefined, "give priceListId or country"),
  output: z.object({
    applied: z.number().int(),
    dryRun: z.boolean(),
    priceListId: uuid,
    currency: currencySchema,
    results: z.array(
      z.object({
        index: z.number().int(),
        variantId: uuid.nullable(),
        sku: z.string().nullable(),
        oldAmountMinor: z.number().int().nullable(),
        newAmountMinor: z.number().int(),
        status: z.enum(["ok", "unchanged", "error"]),
        error: z.string().optional(),
        /** The new price reached the compare-at ("was") price, so the compare-at was cleared. */
        compareAtDropped: z.boolean().optional(),
      }),
    ),
  }),
  scope: "pricing:propose",
});

// ---- variants and prices (staff) -------------------------------------------------------------------
export const createVariantRoute = defineRoute({
  name: "create_variant",
  method: "POST",
  path: "/v1/admin/products/:id/variants",
  input: variantInputSchema.extend({ id: uuid }),
  output: variantSchema,
  scope: "catalog:write",
});
export const updateVariantRoute = defineRoute({
  name: "update_variant",
  method: "PATCH",
  path: "/v1/admin/variants/:id",
  input: z.object({
    id: uuid,
    sku: z.string().min(1).max(64).optional(),
    name: localizedTextSchema.optional(),
    weightG: z.number().int().positive().nullish(),
    active: z.boolean().optional(),
  }),
  output: variantSchema,
  scope: "catalog:write",
});
export const archiveVariantRoute = defineRoute({
  name: "archive_variant",
  method: "DELETE",
  path: "/v1/admin/variants/:id",
  input: z.object({ id: uuid }),
  output: variantSchema,
  scope: "catalog:write",
});
export const setVariantPriceRoute = defineRoute({
  name: "set_variant_price",
  method: "PUT",
  path: "/v1/admin/variants/:id/prices/:priceListId",
  input: z.object({ id: uuid, priceListId: uuid, amountMinor: minorSchema, compareAtMinor: minorSchema.nullable().optional() }),
  output: variantSchema,
  scope: "pricing:propose",
});
export const removeVariantPriceRoute = defineRoute({
  name: "remove_variant_price",
  method: "DELETE",
  path: "/v1/admin/variants/:id/prices/:priceListId",
  input: z.object({ id: uuid, priceListId: uuid }),
  output: variantSchema,
  scope: "pricing:propose",
});
export const listPriceListsRoute = defineRoute({
  name: "list_price_lists",
  method: "GET",
  path: "/v1/admin/price-lists",
  input: z.object({}),
  output: z.object({ priceLists: z.array(priceListAdminSchema) }),
  scope: "catalog:read",
});
export const createPriceListRoute = defineRoute({
  name: "create_price_list",
  method: "POST",
  path: "/v1/admin/price-lists",
  input: z.object({
    name: z.string().min(1).max(100),
    currency: currencySchema,
    countryCode: countryCodeSchema.nullish(),
    /** Start the draft as a full copy of this list's prices (currency must match). The shop uses one list per product, so a country list hides variants it does not price: copy the live list first. */
    copyFromPriceListId: uuid.optional(),
  }),
  output: priceListAdminSchema,
  scope: "pricing:propose",
});
export const publishPriceListRoute = defineRoute({
  name: "publish_price_list",
  method: "POST",
  path: "/v1/admin/price-lists/:id/publish",
  input: z.object({ id: uuid }),
  output: priceListAdminSchema,
  scope: "pricing:publish",
});

// ---- media (staff) ------------------------------------------------------------------------------------
export const uploadMediaRoute = defineRoute({
  name: "upload_media",
  method: "POST",
  path: "/v1/admin/media/base64",
  input: z.object({
    filename: z.string().max(200).optional(),
    dataBase64: z.string().min(1).max(Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 8),
    alt: localizedTextSchema.default({}),
    productId: uuid.optional(),
  }),
  output: mediaImageSchema.extend({ productId: uuid.nullable() }),
  scope: "media:write",
});
// ---- media import (agents: ChatGPT file attachments or https URLs) --------------------------------------
/** The object ChatGPT passes for an attached file (see `_meta["openai/fileParams"]`). */
export const chatgptFileSchema = z.object({
  download_url: z.string().min(1).max(4096),
  file_id: z.string().min(1).max(200),
  mime_type: z.string().max(100).optional(),
  file_name: z.string().max(300).optional(),
});
export const MAX_IMPORT_BULK = 50;
const importMediaTarget = {
  /** Localized alt text for the photo. */
  alt: localizedTextSchema.default({}),
  /** Attach to this product (append at the end unless `position`); give productId or sku, not both. */
  productId: uuid.optional(),
  /** Attach to the product that owns this variant SKU. */
  sku: z.string().min(1).max(64).optional(),
  /** 0-based slot in the product's photos; default is the end. */
  position: z.number().int().min(0).max(19).optional(),
};
const oneProductRef = (v: { productId?: unknown; sku?: unknown }) => !(v.productId && v.sku);
const mediaWithProduct = mediaImageSchema.extend({ productId: uuid.nullable() });
export const importMediaRoute = defineRoute({
  name: "import_media",
  method: "POST",
  path: "/v1/admin/media/import",
  input: z
    .object({
      /** A file the user attached in ChatGPT. */
      image: chatgptFileSchema.optional(),
      /** Or an https URL of an image (max 10 MB). */
      url: z.string().min(1).max(4096).optional(),
      ...importMediaTarget,
      idempotencyKey: z.string().min(8).max(128).optional(),
    })
    .refine((v) => !!v.image !== !!v.url, { message: "give exactly one of image or url" })
    .refine(oneProductRef, { message: "give productId or sku, not both" }),
  output: mediaWithProduct,
  scope: "media:write",
  mcpMeta: { "openai/fileParams": ["image"] },
});
export const importMediaItemSchema = z
  .object({
    /** Index into the top-level `images` array (files attached in ChatGPT). */
    imageIndex: z.number().int().min(0).max(MAX_IMPORT_BULK - 1).optional(),
    /** Or an https URL of an image. */
    url: z.string().min(1).max(4096).optional(),
    ...importMediaTarget,
    /** append (default) adds after the product's photos; replace detaches the product's current photos first, then uses the imported ones in item order. If any item of a product says replace, that product is replaced. */
    mode: z.enum(["append", "replace"]).default("append"),
  })
  .refine((v) => (v.imageIndex !== undefined) !== !!v.url, { message: "give exactly one of imageIndex or url" })
  .refine(oneProductRef, { message: "give productId or sku, not both" });
export const importMediaBulkRoute = defineRoute({
  name: "import_media_bulk",
  method: "POST",
  path: "/v1/admin/media/import-bulk",
  input: z.object({
    /** Files the user attached in ChatGPT; items point at them with imageIndex. */
    images: z.array(chatgptFileSchema).max(MAX_IMPORT_BULK).optional(),
    items: z.array(importMediaItemSchema).min(1).max(MAX_IMPORT_BULK),
    idempotencyKey: z.string().min(8).max(128).optional(),
  }),
  output: z.object({
    results: z.array(
      z.object({
        index: z.number().int(),
        ok: z.boolean(),
        media: mediaWithProduct.optional(),
        productId: uuid.nullable().optional(),
        error: z.object({ code: z.string(), message: z.string() }).optional(),
      }),
    ),
    /** One entry per product that asked for replace: whether its photos were replaced, and the media ids detached (kept untouched when any of its images failed). */
    products: z.array(z.object({ productId: uuid, replaced: z.boolean(), detachedMediaIds: z.array(uuid) })),
  }),
  scope: "media:write",
  mcpMeta: { "openai/fileParams": ["images"] },
});
export const listMediaRoute = defineRoute({
  name: "list_media",
  method: "GET",
  path: "/v1/admin/media",
  input: z.object({ productId: uuid.optional(), unattached: z.coerce.boolean().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  output: z.object({ media: z.array(mediaImageSchema.extend({ productId: uuid.nullable() })) }),
  scope: "catalog:read",
});
export const updateMediaRoute = defineRoute({
  name: "update_media",
  method: "PATCH",
  path: "/v1/admin/media/:id",
  input: z.object({ id: uuid, alt: localizedTextSchema.optional() }),
  output: mediaImageSchema.extend({ productId: uuid.nullable() }),
  scope: "media:write",
});
export const deleteMediaRoute = defineRoute({
  name: "delete_media",
  method: "DELETE",
  path: "/v1/admin/media/:id",
  input: z.object({ id: uuid }),
  output: z.object({ id: uuid, deleted: z.literal(true) }),
  scope: "media:write",
});
export const setProductMediaRoute = defineRoute({
  name: "set_product_media",
  method: "PUT",
  path: "/v1/admin/products/:id/media",
  input: z.object({ id: uuid, mediaIds: z.array(uuid).max(20) }),
  output: adminProductSchema,
  scope: "media:write",
});

// ---- public catalog -----------------------------------------------------------------------------------
const publicCtx = { locale: localeSchema.default("en"), country: countryCodeSchema, /** Buyer region: products hidden for it are left out. */ region: regionSchema.optional() };
export const publicListCategoriesRoute = defineRoute({
  name: "browse_categories",
  method: "GET",
  path: "/v1/catalog/categories",
  input: z.object(publicCtx),
  output: z.object({ categories: z.array(publicCategorySchema) }),
  scope: "public",
});
export const publicListProductsRoute = defineRoute({
  name: "browse_products",
  method: "GET",
  path: "/v1/catalog/products",
  input: z.object({
    ...publicCtx,
    /** Category slug; includes its sub-categories. */
    category: z.string().optional(),
    q: z.string().max(100).optional(),
    /** "true" keeps only products with a compare-at (was) price, i.e. deals. */
    onSale: z.enum(["true", "false"]).optional(),
    /** "discount" orders by the biggest percentage off first; default is newest-first. */
    sort: z.enum(["discount"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(24),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({ products: z.array(publicProductSchema), total: z.number().int() }),
  scope: "public",
});
export const publicGetProductRoute = defineRoute({
  name: "browse_product",
  method: "GET",
  path: "/v1/catalog/products/:slug",
  input: z.object({ ...publicCtx, slug: z.string() }),
  output: publicProductSchema,
  scope: "public",
});
