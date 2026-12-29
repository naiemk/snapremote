import { z } from "zod";
import { defineRoute } from "./index.js";
import { countryCodeSchema, currencySchema, localeSchema, minorSchema, productStatusSchema } from "./commerce.js";
import { regionSchema } from "./regions.js";
import { cartDtoSchema } from "./orders.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const slugSchema = z.string().min(1).max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lowercase letters, digits and dashes");
const text = z.partialRecord(localeSchema, z.string().max(500));

export const PACKAGE_SIZES = ["single", "couple", "family", "large"] as const;
export const PACKAGE_TIERS = ["basic", "standard", "premium"] as const;
export const PACKAGE_CADENCES = ["weekly", "monthly"] as const;
export const PACKAGE_ITEM_KINDS = ["core", "flexible"] as const;
export const packageSizeSchema = z.enum(PACKAGE_SIZES);
export const packageTierSchema = z.enum(PACKAGE_TIERS);
export const packageCadenceSchema = z.enum(PACKAGE_CADENCES);

/** Days a weekly version covers from its weekStart. */
export const PACKAGE_WEEK_DAYS = 7;
/** Minimum projected margin (basis points of price) before the planner flags a version, unless settings override it. */
export const DEFAULT_PACKAGE_MARGIN_FLOOR_BPS = 2200;

// ---- admin shapes -------------------------------------------------------------------------------
export const packagePriceSchema = z.object({ countryCode: countryCodeSchema, currency: currencySchema, priceMinor: minorSchema.positive() });
export const packageItemInputSchema = z.object({
  variantId: uuid,
  qty: z.number().int().min(1).max(99),
  kind: z.enum(PACKAGE_ITEM_KINDS).default("core"),
  categoryId: uuid.nullish(),
  /** Estimated vendor cost of one unit, in IRR rials (planner input). */
  unitCostIrr: minorSchema.nullish(),
});
export const categoryBudgetSchema = z.object({ categoryId: uuid, pct: z.number().int().min(0).max(100) });
export const packageItemSchema = z.object({
  id: uuid,
  variantId: uuid,
  sku: z.string(),
  name: z.partialRecord(localeSchema, z.string()),
  qty: z.number().int().positive(),
  kind: z.enum(PACKAGE_ITEM_KINDS),
  categoryId: uuid.nullable(),
  unitCostIrr: z.number().int().nonnegative().nullable(),
});
export const packageVersionSchema = z.object({
  id: uuid,
  planId: uuid,
  weekStart: ymd,
  status: productStatusSchema,
  notes: text,
  categoryBudgets: z.array(categoryBudgetSchema),
  publishedAt: iso.nullable(),
  items: z.array(packageItemSchema),
});
export const packagePlanSchema = z.object({
  id: uuid,
  slug: z.string(),
  name: text,
  description: text,
  size: packageSizeSchema,
  tier: packageTierSchema,
  cadence: packageCadenceSchema,
  status: productStatusSchema,
  prices: z.array(packagePriceSchema),
  versions: z.array(packageVersionSchema),
});
export type PackagePlan = z.infer<typeof packagePlanSchema>;
export const packageMarginSchema = z.object({
  versionId: uuid,
  countryCode: countryCodeSchema,
  currency: currencySchema,
  priceMinor: minorSchema,
  /** Sum of qty * unitCostIrr (rials); null when an item has no cost yet. */
  costIrr: z.number().int().nullable(),
  /** IRR per one major unit of the currency, from settings. */
  fxIrrPerMajor: z.number().int().nullable(),
  costMinor: minorSchema.nullable(),
  marginMinor: z.number().int().nullable(),
  marginBps: z.number().int().nullable(),
  floorBps: z.number().int(),
  belowFloor: z.boolean().nullable(),
  /** Retail value of the contents at the country's price list; the package discount is retail minus price. */
  retailMinor: minorSchema.nullable(),
});
export type PackageMargin = z.infer<typeof packageMarginSchema>;

const planFields = {
  name: text,
  description: text.optional(),
  size: packageSizeSchema,
  tier: packageTierSchema,
  cadence: packageCadenceSchema,
  prices: z.array(packagePriceSchema).max(10),
};
export const listPackagesAdminRoute = defineRoute({
  name: "list_packages",
  method: "GET",
  path: "/v1/admin/packages",
  input: z.object({ status: productStatusSchema.optional() }),
  output: z.object({ packages: z.array(packagePlanSchema) }),
  scope: "catalog:read",
});
export const getPackageAdminRoute = defineRoute({
  name: "get_package",
  method: "GET",
  path: "/v1/admin/packages/:id",
  input: z.object({ id: uuid }),
  output: packagePlanSchema,
  scope: "catalog:read",
});
export const createPackageRoute = defineRoute({
  name: "create_package",
  method: "POST",
  path: "/v1/admin/packages",
  input: z.object({ slug: slugSchema, ...planFields }),
  output: packagePlanSchema,
  scope: "catalog:write",
});
export const updatePackageRoute = defineRoute({
  name: "update_package",
  method: "PATCH",
  path: "/v1/admin/packages/:id",
  input: z.object({ id: uuid, name: text.optional(), description: text.optional(), prices: z.array(packagePriceSchema).max(10).optional() }),
  output: packagePlanSchema,
  scope: "catalog:write",
});
export const publishPackageRoute = defineRoute({
  name: "publish_package",
  method: "POST",
  path: "/v1/admin/packages/:id/publish",
  input: z.object({ id: uuid }),
  output: packagePlanSchema,
  scope: "catalog:write",
});
export const unpublishPackageRoute = defineRoute({
  name: "unpublish_package",
  method: "POST",
  path: "/v1/admin/packages/:id/unpublish",
  input: z.object({ id: uuid }),
  output: packagePlanSchema,
  scope: "catalog:write",
});
const versionFields = { notes: text.optional(), categoryBudgets: z.array(categoryBudgetSchema).max(30).optional(), items: z.array(packageItemInputSchema).min(1).max(60) };
export const createPackageVersionRoute = defineRoute({
  name: "create_package_version",
  method: "POST",
  path: "/v1/admin/packages/:id/versions",
  input: z.object({ id: uuid, weekStart: ymd, ...versionFields }),
  output: packageVersionSchema,
  scope: "catalog:write",
});
export const updatePackageVersionRoute = defineRoute({
  name: "update_package_version",
  method: "PUT",
  path: "/v1/admin/package-versions/:id",
  input: z.object({ id: uuid, ...versionFields }),
  output: packageVersionSchema,
  scope: "catalog:write",
});
export const publishPackageVersionRoute = defineRoute({
  name: "publish_package_version",
  method: "POST",
  path: "/v1/admin/package-versions/:id/publish",
  input: z.object({ id: uuid }),
  output: packageVersionSchema,
  scope: "catalog:write",
});
export const unpublishPackageVersionRoute = defineRoute({
  name: "unpublish_package_version",
  method: "POST",
  path: "/v1/admin/package-versions/:id/unpublish",
  input: z.object({ id: uuid }),
  output: packageVersionSchema,
  scope: "catalog:write",
});
export const packageMarginRoute = defineRoute({
  name: "get_package_margin",
  method: "GET",
  path: "/v1/admin/package-versions/:id/margin",
  input: z.object({ id: uuid, country: countryCodeSchema }),
  output: packageMarginSchema,
  scope: "catalog:read",
});

// ---- public (buyer) shapes ----------------------------------------------------------------------
export const publicPackageItemSchema = z.object({
  variantId: uuid,
  name: z.string(),
  unit: z.string(),
  qty: z.number().int().positive(),
  kind: z.enum(PACKAGE_ITEM_KINDS),
  unitPriceMinor: minorSchema,
});
export const publicPackageSchema = z.object({
  id: uuid,
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  locale: localeSchema,
  size: packageSizeSchema,
  tier: packageTierSchema,
  cadence: packageCadenceSchema,
  price: z.object({ amountMinor: minorSchema, currency: currencySchema }),
  /** Null only on the list. */
  contents: z
    .object({
      versionId: uuid,
      weekStart: ymd,
      /** "What changes this week", already in the requested locale (empty string when none). */
      whatChanges: z.string(),
      retailMinor: minorSchema,
      savingMinor: minorSchema,
      items: z.array(publicPackageItemSchema),
    })
    .nullable(),
  /** Other published weeks, for the "what changes weekly" preview. */
  upcomingWeeks: z.array(z.object({ weekStart: ymd, whatChanges: z.string() })),
});
export type PublicPackage = z.infer<typeof publicPackageSchema>;
const ctx = { locale: localeSchema.default("en"), country: countryCodeSchema, region: regionSchema.optional() };
export const publicListPackagesRoute = defineRoute({
  name: "browse_packages",
  method: "GET",
  path: "/v1/packages",
  input: z.object(ctx),
  output: z.object({ packages: z.array(publicPackageSchema) }),
  scope: "public",
});
export const publicGetPackageRoute = defineRoute({
  name: "browse_package",
  method: "GET",
  path: "/v1/packages/:slug",
  input: z.object({ ...ctx, slug: z.string(), date: ymd.optional() }),
  output: publicPackageSchema,
  scope: "public",
});

// ---- cart ----------------------------------------------------------------------------------------
export const addCartPackageRoute = defineRoute({
  name: "add_cart_package",
  method: "PUT",
  path: "/v1/cart/deliveries/:id/package",
  input: z.object({ id: uuid, packagePlanId: uuid, /** Buyer region: sets the basket region so per-region hiding applies to package-only baskets. */ region: regionSchema.optional() }),
  output: cartDtoSchema,
  scope: "self",
});
export const removeCartPackageRoute = defineRoute({
  name: "remove_cart_package",
  method: "DELETE",
  path: "/v1/cart/deliveries/:id/package",
  input: z.object({ id: uuid }),
  output: cartDtoSchema,
  scope: "self",
});
