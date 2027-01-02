import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  char,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  real,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const xid8 = customType<{ data: string }>({ dataType: () => "xid8" });

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    email: text("email").notNull(),
    name: text("name"),
    locale: text("locale").notNull().default("en"),
    // Better Auth fields
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    /** "buyer" (email OTP) or "staff" (password + TOTP). Roles live in staff_roles. */
    kind: text("kind").notNull().default("buyer"),
    /** Guest checkout (Better Auth anonymous plugin): a throwaway buyer with a placeholder email; links to a real account later. */
    isAnonymous: boolean("is_anonymous").notNull().default(false),
    /** E.164 (account profile; recipients keep their own phone). */
    phone: text("phone"),
    marketingConsent: boolean("marketing_consent").notNull().default(false),
    /** Set when the account PII was erased (the row stays for ledger, payment and order references). */
    anonymisedAt: timestamp("anonymised_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("users_email_uq").on(sql`lower(${t.email})`)],
);

/** A buyer's request to erase their personal data. One open (pending) request per user; staff process it. */
export const accountDeletionRequests = pgTable(
  "account_deletion_requests",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** pending | processed | rejected */
    status: text("status").notNull().default("pending"),
    requestedAt: createdAt(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    processedBy: uuid("processed_by").references(() => users.id),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("account_deletion_open_uq").on(t.userId).where(sql`${t.status} = 'pending'`),
    index("account_deletion_status_idx").on(t.status, t.requestedAt),
    check("account_deletion_status_chk", sql`${t.status} in ('pending','processed','rejected')`),
  ],
);

export const staffRoles = pgTable(
  "staff_roles",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id").notNull().references(() => users.id),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("staff_roles_user_role_uq").on(t.userId, t.role)],
);

/** Append-only: a trigger (see migrations) rejects UPDATE and DELETE. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    actorId: uuid("actor_id"),
    /** user | staff | token */
    actorType: text("actor_type"),
    before: jsonb("before"),
    after: jsonb("after"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_entity_idx").on(t.entityType, t.entityId)],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const countries = pgTable("countries", {
  code: text("code").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  addressSchema: jsonb("address_schema").notNull(),
});

// ---- Better Auth tables ---------------------------------------------------
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sessions_token_uq").on(t.token), index("sessions_user_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

export const twoFactors = pgTable(
  "two_factors",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (t) => [index("two_factors_user_idx").on(t.userId)],
);

// ---- API tokens (agents / MCP) ---------------------------------------------
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    name: text("name").notNull(),
    /** Non-secret identifier shown in lists, e.g. "sr_ab12cd34". */
    prefix: text("prefix").notNull(),
    /** sha256 hex of the full token. The token itself is never stored. */
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes").array().notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    /** Set when minted by another token; a revoked ancestor revokes the descendants. */
    parentTokenId: uuid("parent_token_id").references((): AnyPgColumn => apiTokens.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("api_tokens_hash_uq").on(t.tokenHash)],
);

// ============================================================================
// M1 commerce data model (migration 0004_m1_commerce)
// Conventions: money = bigint minor units + char(3) currency; timestamptz; soft delete via archived_at
// for catalog/customers; no delete for orders, payments, ledger, audit.
// ============================================================================
const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const archivedAt = () => timestamp("archived_at", { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "bigint" }).notNull();
const currency = (name = "currency") => char(name, { length: 3 }).notNull();
const currencyChk = (table: string, col: AnyPgColumn) =>
  check(`${table}_currency_fmt_chk`, sql`${col} ~ '^[A-Z]{3}$'`);
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const LOCALES = ["en", "sv", "fa", "tr"] as const;

export const productStatus = pgEnum("product_status", ["draft", "published", "archived"]);
export const priceListStatus = pgEnum("price_list_status", ["draft", "published", "archived"]);
export const orderState = pgEnum("order_state", [
  "draft",
  "awaiting_payment",
  "paid",
  "in_progress",
  "completed",
  "partially_refunded",
  "refunded",
  "expired",
  "cancelled",
]);
export const deliveryState = pgEnum("delivery_state", [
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
]);
export const paymentRail = pgEnum("payment_rail", ["fake", "paypal", "crypto", "wallet"]);
export const paymentIntentState = pgEnum("payment_intent_state", [
  "created",
  "pending",
  "confirmed",
  "underpaid",
  "overpaid",
  "expired",
  "failed",
]);
export const refundState = pgEnum("refund_state", ["pending", "succeeded", "failed"]);
export const fulfillmentState = pgEnum("fulfillment_state", ["open", "claimed", "placed", "reconciled", "closed"]);
export const substitutionRule = pgEnum("substitution_rule", ["best_match", "contact_me", "refund"]);
export const substitutionState = pgEnum("substitution_state", ["proposed", "accepted", "rejected", "applied"]);
export const ledgerAccountType = pgEnum("ledger_account_type", ["asset", "liability", "equity", "revenue", "expense", "other"]);
export const outboxStatus = pgEnum("outbox_status", ["pending", "sent", "failed"]);

// ---- catalog ----------------------------------------------------------------
export const categories = pgTable(
  "categories",
  {
    id: id(),
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id),
    slug: text("slug").notNull(),
    /** {en, sv, fa, tr} */
    name: jsonb("name").notNull().default(sql`'{}'::jsonb`),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [uniqueIndex("categories_slug_uq").on(t.slug), index("categories_parent_idx").on(t.parentId)],
);

export const products = pgTable(
  "products",
  {
    id: id(),
    slug: text("slug").notNull(),
    categoryId: uuid("category_id").references(() => categories.id),
    status: productStatus("status").notNull().default("draft"),
    /** kg, pcs, ... */
    unit: text("unit").notNull().default("pcs"),
    perishable: boolean("perishable").notNull().default(false),
    /** Essentials get priority when picking substitutes. */
    essential: boolean("essential").notNull().default(false),
    /** Restricted item: cannot be bought at checkout (compliance). */
    restricted: boolean("restricted").notNull().default(false),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [uniqueIndex("products_slug_uq").on(t.slug), index("products_category_idx").on(t.categoryId, t.status)],
);

export const productTranslations = pgTable(
  "product_translations",
  {
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** Machine drafts need a human approval before publishing. */
    approved: boolean("approved").notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.locale] }),
    check("product_translations_locale_chk", sql`${t.locale} in ('en','sv','fa','tr')`),
  ],
);

export const productCountries = pgTable(
  "product_countries",
  {
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    countryCode: text("country_code").notNull().references(() => countries.code),
    available: boolean("available").notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.productId, t.countryCode] }), index("product_countries_country_idx").on(t.countryCode)],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: id(),
    productId: uuid("product_id").notNull().references(() => products.id),
    sku: text("sku").notNull(),
    name: jsonb("name").notNull().default(sql`'{}'::jsonb`),
    attrs: jsonb("attrs").notNull().default(sql`'{}'::jsonb`),
    weightG: integer("weight_g"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [uniqueIndex("product_variants_sku_uq").on(t.sku), index("product_variants_product_idx").on(t.productId)],
);

export const priceLists = pgTable(
  "price_lists",
  {
    id: id(),
    name: text("name").notNull(),
    currency: currency(),
    /** null = all countries */
    countryCode: text("country_code").references(() => countries.code),
    version: integer("version").notNull().default(1),
    status: priceListStatus("status").notNull().default("draft"),
    publishedAt: ts("published_at"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("price_lists_status_idx").on(t.status, t.countryCode), currencyChk("price_lists", t.currency)],
);

export const prices = pgTable(
  "prices",
  {
    id: id(),
    priceListId: uuid("price_list_id").notNull().references(() => priceLists.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull().references(() => productVariants.id),
    /** USD minor units (cents) at launch. */
    amountMinor: money("amount_minor"),
    /** Optional struck-through "was" price shown next to a discount; must exceed amountMinor. */
    compareAtMinor: bigint("compare_at_minor", { mode: "bigint" }),
    currency: currency(),
  },
  (t) => [
    check("prices_compare_at_chk", sql`${t.compareAtMinor} is null or ${t.compareAtMinor} > ${t.amountMinor}`),
    uniqueIndex("prices_list_variant_uq").on(t.priceListId, t.variantId),
    index("prices_variant_idx").on(t.variantId),
    check("prices_amount_chk", sql`${t.amountMinor} >= 0`),
    currencyChk("prices", t.currency),
  ],
);

export const media = pgTable(
  "media",
  {
    id: id(),
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    width: integer("width"),
    height: integer("height"),
    /** Generated renditions: [{name, path, width, height, format}] */
    variants: jsonb("variants").notNull().default(sql`'[]'::jsonb`),
    /** {en, sv, fa, tr} */
    alt: jsonb("alt").notNull().default(sql`'{}'::jsonb`),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    sort: integer("sort").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("media_path_uq").on(t.path), index("media_product_idx").on(t.productId, t.sort)],
);

// ---- vendors, areas, schedules (back office only; never shown to buyers) --------
export const vendors = pgTable(
  "vendors",
  {
    id: id(),
    name: text("name").notNull(),
    /** store | app | bakery | butcher | other */
    kind: text("kind").notNull().default("store"),
    countryCode: text("country_code").notNull().references(() => countries.code),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    contactName: text("contact_name"),
    /** Phone number or handle on the contact channel. */
    contactHandle: text("contact_handle"),
    /** whatsapp | telegram | phone | app | other */
    channel: text("channel").notNull().default("phone"),
    /** Service area slugs this vendor covers; empty = whole country. */
    areaSlugs: text("area_slugs").array().notNull().default(sql`'{}'::text[]`),
    /** Typical delivery fee the vendor charges, IRR minor units. */
    deliveryFeeIrrMinor: bigint("delivery_fee_irr_minor", { mode: "bigint" }),
    /** 0..100, higher is better; used to rank suggestions. */
    reliabilityScore: integer("reliability_score").notNull().default(50),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("vendors_country_idx").on(t.countryCode, t.active),
    check("vendors_reliability_chk", sql`${t.reliabilityScore} between 0 and 100`),
    check("vendors_fee_chk", sql`${t.deliveryFeeIrrMinor} is null or ${t.deliveryFeeIrrMinor} >= 0`),
  ],
);

export const serviceAreas = pgTable(
  "service_areas",
  {
    id: id(),
    countryCode: text("country_code").notNull().references(() => countries.code),
    slug: text("slug").notNull(),
    name: jsonb("name").notNull().default(sql`'{}'::jsonb`),
    /** GeoJSON polygon, optional */
    polygon: jsonb("polygon"),
    timezone: text("timezone").notNull().default("UTC"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("service_areas_slug_uq").on(t.countryCode, t.slug)],
);

export const deliveryDays = pgTable(
  "delivery_days",
  {
    id: id(),
    serviceAreaId: uuid("service_area_id").notNull().references(() => serviceAreas.id, { onDelete: "cascade" }),
    /** 0 = Sunday .. 6 = Saturday */
    weekday: smallint("weekday").notNull(),
    cutoffTime: time("cutoff_time").notNull().default("12:00"),
    leadDays: integer("lead_days").notNull().default(1),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    uniqueIndex("delivery_days_area_weekday_uq").on(t.serviceAreaId, t.weekday),
    check("delivery_days_weekday_chk", sql`${t.weekday} between 0 and 6`),
  ],
);

export const deliveryWindows = pgTable(
  "delivery_windows",
  {
    id: id(),
    serviceAreaId: uuid("service_area_id").notNull().references(() => serviceAreas.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    active: boolean("active").notNull().default(true),
  },
  (t) => [index("delivery_windows_area_idx").on(t.serviceAreaId)],
);

// ---- recipients and addresses --------------------------------------------------
export const recipients = pgTable(
  "recipients",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    /** E.164 */
    phone: text("phone"),
    countryCode: text("country_code").notNull().references(() => countries.code),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [index("recipients_user_idx").on(t.userId)],
);

export const addresses = pgTable(
  "addresses",
  {
    id: id(),
    recipientId: uuid("recipient_id").notNull().references(() => recipients.id),
    countryCode: text("country_code").notNull().references(() => countries.code),
    serviceAreaId: uuid("service_area_id").references(() => serviceAreas.id),
    /** Validated against countries.address_schema in the application. */
    fields: jsonb("fields").notNull(),
    lat: numeric("lat", { precision: 9, scale: 6 }),
    lng: numeric("lng", { precision: 9, scale: 6 }),
    pinAccuracyM: integer("pin_accuracy_m"),
    /** Copied from the country schema (IR: true). When true, lat/lng are required once confirmed. */
    pinRequired: boolean("pin_required").notNull().default(false),
    confirmedAt: ts("confirmed_at"),
    /** sha256 hex of the "Confirm your address" link token (never store the token itself). */
    confirmTokenHash: text("confirm_token_hash"),
    confirmTokenExpiresAt: ts("confirm_token_expires_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    index("addresses_recipient_idx").on(t.recipientId),
    uniqueIndex("addresses_confirm_token_hash_uq").on(t.confirmTokenHash).where(sql`${t.confirmTokenHash} is not null`),
    check("addresses_lat_lng_chk", sql`(${t.lat} is null) = (${t.lng} is null)`),
    check(
      "addresses_pin_confirmed_chk",
      sql`not (${t.pinRequired} and ${t.confirmedAt} is not null and ${t.lat} is null)`,
    ),
  ],
);

// ---- packages (migration 0019_packages) ----------------------------------------
/** A sellable plan (size x tier x cadence). Price is per country, in that country's currency. */
export const packagePlans = pgTable(
  "package_plans",
  {
    id: id(),
    slug: text("slug").notNull(),
    name: jsonb("name").notNull().default(sql`'{}'::jsonb`),
    description: jsonb("description").notNull().default(sql`'{}'::jsonb`),
    /** single | couple | family | large */
    size: text("size").notNull(),
    /** basic | standard | premium */
    tier: text("tier").notNull(),
    /** weekly | monthly */
    cadence: text("cadence").notNull(),
    status: productStatus("status").notNull().default("draft"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    uniqueIndex("package_plans_slug_uq").on(t.slug),
    check("package_plans_size_chk", sql`${t.size} in ('single','couple','family','large')`),
    check("package_plans_tier_chk", sql`${t.tier} in ('basic','standard','premium')`),
    check("package_plans_cadence_chk", sql`${t.cadence} in ('weekly','monthly')`),
  ],
);

export const packagePlanPrices = pgTable(
  "package_plan_prices",
  {
    planId: uuid("plan_id").notNull().references(() => packagePlans.id, { onDelete: "cascade" }),
    countryCode: text("country_code").notNull().references(() => countries.code),
    currency: currency(),
    priceMinor: money("price_minor"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.planId, t.countryCode] }),
    currencyChk("package_plan_prices", t.currency),
    check("package_plan_prices_price_chk", sql`${t.priceMinor} > 0`),
  ],
);

/** One week's contents of a plan. A delivery date picks the published version whose week covers it. */
export const packageVersions = pgTable(
  "package_versions",
  {
    id: id(),
    planId: uuid("plan_id").notNull().references(() => packagePlans.id),
    /** First day (inclusive) of the 7-day window this version is delivered in. */
    weekStart: date("week_start").notNull(),
    status: productStatus("status").notNull().default("draft"),
    /** "What changes this week", per locale. */
    notes: jsonb("notes").notNull().default(sql`'{}'::jsonb`),
    /** [{ categoryId, pct }]: share of the price flexible items may use per category. */
    categoryBudgets: jsonb("category_budgets").notNull().default(sql`'[]'::jsonb`),
    publishedAt: ts("published_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("package_versions_plan_week_uq").on(t.planId, t.weekStart), index("package_versions_status_idx").on(t.status, t.weekStart)],
);

export const packageItems = pgTable(
  "package_items",
  {
    id: id(),
    versionId: uuid("version_id").notNull().references(() => packageVersions.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull().references(() => productVariants.id),
    qty: integer("qty").notNull(),
    /** core | flexible */
    kind: text("kind").notNull().default("core"),
    categoryId: uuid("category_id").references(() => categories.id),
    /** Planner input: estimated vendor cost of one unit in IRR (rials). */
    unitCostIrr: bigint("unit_cost_irr", { mode: "bigint" }),
  },
  (t) => [
    uniqueIndex("package_items_version_variant_uq").on(t.versionId, t.variantId),
    check("package_items_qty_chk", sql`${t.qty} > 0`),
    check("package_items_kind_chk", sql`${t.kind} in ('core','flexible')`),
    check("package_items_cost_chk", sql`${t.unitCostIrr} is null or ${t.unitCostIrr} >= 0`),
  ],
);

// ---- cart ---------------------------------------------------------------------
export const carts = pgTable(
  "carts",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id),
    /** sha256 hex of the anonymous cart token (never store the token itself). */
    anonTokenHash: text("anon_token_hash"),
    currency: currency(),
    /** The shop country the buyer is browsing in: prices come from it until a delivery address is chosen (which must match). */
    countryCode: text("country_code"),
    /** The buyer region (NA/EU/AE/TR/SE) the basket was started in; items hidden for it cannot be checked out. */
    region: text("region"),
    /** open | converted | abandoned */
    status: text("status").notNull().default("open"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("carts_user_idx").on(t.userId, t.status),
    uniqueIndex("carts_anon_token_hash_uq").on(t.anonTokenHash).where(sql`${t.anonTokenHash} is not null`),
    currencyChk("carts", t.currency),
  ],
);

export const cartDeliveries = pgTable(
  "cart_deliveries",
  {
    id: id(),
    cartId: uuid("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
    recipientId: uuid("recipient_id").references(() => recipients.id),
    addressId: uuid("address_id").references(() => addresses.id),
    deliveryDate: date("delivery_date"),
    windowId: uuid("window_id").references(() => deliveryWindows.id),
    /** As soon as possible: the date resolves to the earliest orderable one at quote/order time, no fixed window. */
    asap: boolean("asap").notNull().default(false),
    giftMessage: text("gift_message"),
    /** Card design key (see GIFT_CARDS in schemas); free, no price. */
    giftCard: text("gift_card"),
    /** Omit prices on the packing slip. */
    hidePrices: boolean("hide_prices").notNull().default(false),
    substitutionRule: substitutionRule("substitution_rule").notNull().default("best_match"),
    /** At most one package per delivery; its weekly version is resolved from the delivery date at quote time. */
    packagePlanId: uuid("package_plan_id").references(() => packagePlans.id),
    createdAt: createdAt(),
  },
  (t) => [index("cart_deliveries_cart_idx").on(t.cartId)],
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: id(),
    cartDeliveryId: uuid("cart_delivery_id").notNull().references(() => cartDeliveries.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull().references(() => productVariants.id),
    qty: integer("qty").notNull(),
    /** Per-item override of the delivery's rule. */
    substitutionRule: substitutionRule("substitution_rule"),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("cart_items_delivery_variant_uq").on(t.cartDeliveryId, t.variantId),
    check("cart_items_qty_chk", sql`${t.qty} > 0`),
  ],
);

/** A priced snapshot of a cart that a buyer can turn into an order until it expires. */
export const checkoutQuotes = pgTable(
  "checkout_quotes",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    cartId: uuid("cart_id").notNull().references(() => carts.id),
    cartVersion: integer("cart_version").notNull(),
    currency: currency(),
    totalMinor: money("total_minor"),
    snapshot: jsonb("snapshot").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: ts("consumed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("checkout_quotes_user_idx").on(t.userId, t.createdAt), currencyChk("checkout_quotes", t.currency)],
);

// ---- orders ---------------------------------------------------------------------
export const orders = pgTable(
  "orders",
  {
    id: id(),
    /** Human reference, e.g. SR-26-000123 */
    ref: text("ref").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** Where buyer emails for this order go (guest checkout); null = the account email. Lowercased. */
    receiptEmail: text("receipt_email"),
    cartId: uuid("cart_id").references(() => carts.id),
    state: orderState("state").notNull().default("draft"),
    currency: currency(),
    subtotalMinor: money("subtotal_minor"),
    deliveryFeeMinor: money("delivery_fee_minor").default(sql`0`),
    discountMinor: money("discount_minor").default(sql`0`),
    totalMinor: money("total_minor"),
    version: integer("version").notNull().default(1),
    placedAt: ts("placed_at"),
    paidAt: ts("paid_at"),
    expiresAt: ts("expires_at"),
    /** Client key for order creation: the same (user, key) always returns the same order. */
    idempotencyKey: text("idempotency_key"),
    quoteId: uuid("quote_id"),
    /** True while a sanctions-screening hit is open or confirmed: the order cannot be paid. */
    complianceHold: boolean("compliance_hold").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_ref_uq").on(t.ref),
    uniqueIndex("orders_user_idem_uq").on(t.userId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index("orders_user_idx").on(t.userId, t.createdAt),
    index("orders_state_idx").on(t.state),
    /** Guest checkout: per-receipt-address compliance sums and rate limits. */
    index("orders_receipt_email_idx").on(sql`lower(${t.receiptEmail})`).where(sql`${t.receiptEmail} is not null`),
    unique("orders_id_currency_uq").on(t.id, t.currency),
    currencyChk("orders", t.currency),
    check("orders_amounts_chk", sql`${t.subtotalMinor} >= 0 and ${t.deliveryFeeMinor} >= 0 and ${t.discountMinor} >= 0 and ${t.totalMinor} >= 0`),
    check("orders_total_chk", sql`${t.totalMinor} = ${t.subtotalMinor} + ${t.deliveryFeeMinor} - ${t.discountMinor}`),
  ],
);

export const deliveries = pgTable(
  "deliveries",
  {
    id: id(),
    orderId: uuid("order_id").notNull(),
    ref: text("ref").notNull(),
    state: deliveryState("state").notNull().default("scheduled"),
    recipientId: uuid("recipient_id").references(() => recipients.id),
    /** Snapshot: later address edits never change history. */
    addressSnapshot: jsonb("address_snapshot").notNull(),
    countryCode: text("country_code").notNull().references(() => countries.code),
    serviceAreaId: uuid("service_area_id").references(() => serviceAreas.id),
    deliveryDate: date("delivery_date").notNull(),
    windowId: uuid("window_id").references(() => deliveryWindows.id),
    /** Buyer chose "as soon as possible": deliveryDate is the earliest date at order time; ops show ASAP. */
    asap: boolean("asap").notNull().default(false),
    deliveryFeeMinor: money("delivery_fee_minor").default(sql`0`),
    /** Package discount of this delivery (retail of its package lines minus the package price). */
    discountMinor: money("discount_minor").default(sql`0`),
    currency: currency(),
    giftMessage: text("gift_message"),
    /** Card design key (see GIFT_CARDS in schemas); free, no price. */
    giftCard: text("gift_card"),
    /** Omit prices on the packing slip. */
    hidePrices: boolean("hide_prices").notNull().default(false),
    substitutionRule: substitutionRule("substitution_rule").notNull().default("best_match"),
    /** sha256 hex of the public recipient tracking link token. */
    trackingTokenHash: text("tracking_token_hash").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("deliveries_ref_uq").on(t.ref),
    uniqueIndex("deliveries_tracking_token_hash_uq").on(t.trackingTokenHash),
    currencyChk("deliveries", t.currency),
    unique("deliveries_id_order_uq").on(t.id, t.orderId),
    foreignKey({ name: "deliveries_order_currency_fk", columns: [t.orderId, t.currency], foreignColumns: [orders.id, orders.currency] }),
    index("deliveries_order_idx").on(t.orderId),
    index("deliveries_state_date_idx").on(t.state, t.deliveryDate),
    index("deliveries_country_date_idx").on(t.countryCode, t.deliveryDate),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: id(),
    orderId: uuid("order_id").notNull(),
    deliveryId: uuid("delivery_id").notNull(),
    variantId: uuid("variant_id").notNull().references(() => productVariants.id),
    /** Snapshots */
    nameSnapshot: jsonb("name_snapshot").notNull(),
    unit: text("unit").notNull(),
    priceListId: uuid("price_list_id").references(() => priceLists.id),
    /** Snapshot of price_lists.version at order time. */
    priceListVersion: integer("price_list_version").notNull(),
    /** Snapshot: estimated vendor cost in IRR minor units, and the FX rate it used. */
    estCostIrrMinor: bigint("est_cost_irr_minor", { mode: "bigint" }),
    fxRateRef: text("fx_rate_ref"),
    qty: integer("qty").notNull(),
    unitPriceMinor: money("unit_price_minor"),
    lineTotalMinor: money("line_total_minor"),
    currency: currency(),
    substitutionRule: substitutionRule("substitution_rule"),
    /** Set when the line came from a package; the order's discount carries the package price. */
    packageVersionId: uuid("package_version_id").references(() => packageVersions.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId),
    index("order_items_delivery_idx").on(t.deliveryId),
    check("order_items_qty_chk", sql`${t.qty} > 0 and ${t.unitPriceMinor} >= 0 and ${t.lineTotalMinor} >= 0`),
    check("order_items_line_total_chk", sql`${t.lineTotalMinor} = ${t.qty} * ${t.unitPriceMinor}`),
    check("order_items_est_cost_chk", sql`${t.estCostIrrMinor} is null or ${t.estCostIrrMinor} >= 0`),
    currencyChk("order_items", t.currency),
    foreignKey({ name: "order_items_delivery_order_fk", columns: [t.deliveryId, t.orderId], foreignColumns: [deliveries.id, deliveries.orderId] }),
    foreignKey({ name: "order_items_order_currency_fk", columns: [t.orderId, t.currency], foreignColumns: [orders.id, orders.currency] }),
  ],
);

export const substitutions = pgTable(
  "substitutions",
  {
    id: id(),
    orderItemId: uuid("order_item_id").notNull().references(() => orderItems.id),
    substituteVariantId: uuid("substitute_variant_id").notNull().references(() => productVariants.id),
    state: substitutionState("state").notNull().default("proposed"),
    rule: substitutionRule("rule").notNull(),
    originalPriceMinor: money("original_price_minor"),
    substitutePriceMinor: money("substitute_price_minor"),
    /** substitute - original; negative = refund, positive = absorbed unless the buyer consented. */
    diffMinor: money("diff_minor"),
    currency: currency(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("substitutions_item_idx").on(t.orderItemId), currencyChk("substitutions", t.currency)],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    deliveryId: uuid("delivery_id").references(() => deliveries.id),
    type: text("type").notNull(),
    fromState: text("from_state"),
    toState: text("to_state"),
    actorId: uuid("actor_id"),
    actorType: text("actor_type"),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId, t.createdAt), index("order_events_delivery_idx").on(t.deliveryId)],
);

// ---- payments ---------------------------------------------------------------------
export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: id(),
    orderId: uuid("order_id").notNull(),
    rail: paymentRail("rail").notNull(),
    state: paymentIntentState("state").notNull().default("created"),
    amountMinor: money("amount_minor"),
    currency: currency(),
    providerId: text("provider_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    expiresAt: ts("expires_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("payment_intents_idem_uq").on(t.idempotencyKey),
    uniqueIndex("payment_intents_provider_uq").on(t.rail, t.providerId).where(sql`${t.providerId} is not null`),
    index("payment_intents_order_idx").on(t.orderId),
    index("payment_intents_state_expires_idx").on(t.state, t.expiresAt),
    currencyChk("payment_intents", t.currency),
    foreignKey({ name: "payment_intents_order_currency_fk", columns: [t.orderId, t.currency], foreignColumns: [orders.id, orders.currency] }),
    check("payment_intents_amount_chk", sql`${t.amountMinor} > 0`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    intentId: uuid("intent_id").notNull().references(() => paymentIntents.id),
    orderId: uuid("order_id").notNull(),
    rail: paymentRail("rail").notNull(),
    providerPaymentId: text("provider_payment_id").notNull(),
    amountMinor: money("amount_minor"),
    currency: currency(),
    /** Raw provider payload, for disputes and reconciliation. */
    raw: jsonb("raw").notNull().default(sql`'{}'::jsonb`),
    capturedAt: ts("captured_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("payments_provider_uq").on(t.rail, t.providerPaymentId),
    index("payments_order_idx").on(t.orderId),
    index("payments_intent_idx").on(t.intentId),
    unique("payments_id_currency_uq").on(t.id, t.currency),
    currencyChk("payments", t.currency),
    foreignKey({ name: "payments_order_currency_fk", columns: [t.orderId, t.currency], foreignColumns: [orders.id, orders.currency] }),
    check("payments_amount_chk", sql`${t.amountMinor} > 0`),
  ],
);

export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    paymentId: uuid("payment_id").notNull(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    deliveryId: uuid("delivery_id").references(() => deliveries.id),
    rail: paymentRail("rail").notNull(),
    state: refundState("state").notNull().default("pending"),
    amountMinor: money("amount_minor"),
    currency: currency(),
    reason: text("reason").notNull(),
    providerRefundId: text("provider_refund_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    /** Lease: set while a request is calling the provider for this refund, so a concurrent retry does not POST again. */
    attemptAt: timestamp("attempt_at", { withTimezone: true }),
    /** Set when the refund is a support credit (care_issues.id). Plain column: care_issues.refund_id already points the other way. */
    careIssueId: uuid("care_issue_id"),
    /** Set when the refund executes an approved proposal (proposals.id): one live refund per proposal. */
    proposalId: uuid("proposal_id"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("refunds_idem_uq").on(t.idempotencyKey),
    index("refunds_order_idx").on(t.orderId),
    index("refunds_payment_idx").on(t.paymentId),
    index("refunds_care_issue_idx").on(t.careIssueId),
    index("refunds_proposal_idx").on(t.proposalId),
    index("refunds_unsettled_idx").on(t.state).where(sql`${t.state} <> 'succeeded'`),
    uniqueIndex("refunds_provider_uq").on(t.rail, t.providerRefundId).where(sql`${t.providerRefundId} is not null`),
    currencyChk("refunds", t.currency),
    foreignKey({ name: "refunds_payment_currency_fk", columns: [t.paymentId, t.currency], foreignColumns: [payments.id, payments.currency] }),
    check("refunds_amount_chk", sql`${t.amountMinor} > 0`),
  ],
);

// ---- ledger (double entry; append-only via triggers, balanced via deferred constraint trigger) ----
export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: id(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    type: ledgerAccountType("type").notNull(),
    /** Only name and active may change after creation (trigger-enforced); rows are never deleted. */
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("ledger_accounts_code_uq").on(t.code)],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: id(),
    /** Idempotent posting: one entry per business event, e.g. "payment:<id>:cash_receipt". */
    postingKey: text("posting_key").notNull(),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    memo: text("memo"),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull().defaultNow(),
    /** Transaction that created the entry; lines may only be added in that same transaction (trigger-enforced). */
    postedXid: xid8("posted_xid").notNull().default(sql`pg_current_xact_id()`),
  },
  (t) => [uniqueIndex("journal_entries_posting_key_uq").on(t.postingKey), index("journal_entries_source_idx").on(t.sourceType, t.sourceId)],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    entryId: uuid("entry_id").notNull().references(() => journalEntries.id),
    accountId: uuid("account_id").notNull().references(() => ledgerAccounts.id),
    debitMinor: bigint("debit_minor", { mode: "bigint" }).notNull().default(sql`0`),
    creditMinor: bigint("credit_minor", { mode: "bigint" }).notNull().default(sql`0`),
    currency: currency(),
  },
  (t) => [
    index("journal_lines_entry_idx").on(t.entryId),
    index("journal_lines_account_idx").on(t.accountId),
    currencyChk("journal_lines", t.currency),
    check(
      "journal_lines_one_side_chk",
      sql`${t.debitMinor} >= 0 and ${t.creditMinor} >= 0 and (${t.debitMinor} > 0) <> (${t.creditMinor} > 0)`,
    ),
  ],
);

// ---- fulfillment -------------------------------------------------------------------
export const fulfillmentTasks = pgTable(
  "fulfillment_tasks",
  {
    id: id(),
    deliveryId: uuid("delivery_id").notNull().references(() => deliveries.id),
    state: fulfillmentState("state").notNull().default("open"),
    vendorId: uuid("vendor_id").references(() => vendors.id),
    attempt: integer("attempt").notNull().default(1),
    deadlineAt: ts("deadline_at"),
    placedAt: ts("placed_at"),
    actualCostMinor: bigint("actual_cost_minor", { mode: "bigint" }),
    costCurrency: char("cost_currency", { length: 3 }),
    receiptMediaId: uuid("receipt_media_id").references(() => media.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("fulfillment_tasks_delivery_attempt_uq").on(t.deliveryId, t.attempt),
    index("fulfillment_tasks_queue_idx").on(t.state, t.deadlineAt),
    check("fulfillment_tasks_cost_currency_chk", sql`${t.actualCostMinor} is null or ${t.costCurrency} is not null`),
    check("fulfillment_tasks_cost_currency_fmt_chk", sql`${t.costCurrency} is null or ${t.costCurrency} ~ '^[A-Z]{3}$'`),
  ],
);

/** One attempt to place a delivery with a vendor: who, expected cost, and the Persian order text that was sent. */
export const fulfillmentAttempts = pgTable(
  "fulfillment_attempts",
  {
    id: id(),
    deliveryId: uuid("delivery_id").notNull().references(() => deliveries.id),
    taskId: uuid("task_id").notNull().references(() => fulfillmentTasks.id),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id),
    attemptNo: integer("attempt_no").notNull(),
    expectedCostIrrMinor: bigint("expected_cost_irr_minor", { mode: "bigint" }),
    vendorRef: text("vendor_ref"),
    messageText: text("message_text").notNull(),
    placedBy: uuid("placed_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("fulfillment_attempts_delivery_no_uq").on(t.deliveryId, t.attemptNo),
    check("fulfillment_attempts_cost_chk", sql`${t.expectedCostIrrMinor} is null or ${t.expectedCostIrrMinor} >= 0`),
  ],
);

/** The vendor's receipt for a delivery: photo + lines, actual cost in IRR, and the COGS posting made from it. */
export const receiptCaptures = pgTable(
  "receipt_captures",
  {
    id: id(),
    deliveryId: uuid("delivery_id").notNull().references(() => deliveries.id),
    taskId: uuid("task_id").notNull().references(() => fulfillmentTasks.id),
    vendorId: uuid("vendor_id").references(() => vendors.id),
    mediaId: uuid("media_id").notNull().references(() => media.id),
    productsIrrMinor: bigint("products_irr_minor", { mode: "bigint" }).notNull(),
    vendorFeeIrrMinor: bigint("vendor_fee_irr_minor", { mode: "bigint" }).notNull().default(sql`0`),
    /** Snapshot: sum of order_items.est_cost_irr_minor * qty for the delivery; null when any item has no estimate. */
    estimatedIrrMinor: bigint("estimated_irr_minor", { mode: "bigint" }),
    /** IRR per 1 major unit of the order currency, used to convert the cost for the ledger. */
    fxIrrPerMajor: bigint("fx_irr_per_major", { mode: "bigint" }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    cogsProductsMinor: bigint("cogs_products_minor", { mode: "bigint" }).notNull(),
    cogsFeeMinor: bigint("cogs_fee_minor", { mode: "bigint" }).notNull(),
    /** The Idempotency-Key of the capture, so a retry replays and a different key for the same delivery is a conflict. */
    idempotencyKey: text("idempotency_key").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("receipt_captures_delivery_uq").on(t.deliveryId),
    check("receipt_captures_amounts_chk", sql`${t.productsIrrMinor} >= 0 and ${t.vendorFeeIrrMinor} >= 0 and ${t.fxIrrPerMajor} > 0 and ${t.cogsProductsMinor} >= 0 and ${t.cogsFeeMinor} >= 0`),
  ],
);

export const receiptLines = pgTable(
  "receipt_lines",
  {
    id: id(),
    receiptId: uuid("receipt_id").notNull().references(() => receiptCaptures.id),
    orderItemId: uuid("order_item_id").references(() => orderItems.id),
    description: text("description").notNull(),
    qty: integer("qty").notNull(),
    weightGrams: integer("weight_grams"),
    costIrrMinor: bigint("cost_irr_minor", { mode: "bigint" }).notNull(),
  },
  (t) => [index("receipt_lines_receipt_idx").on(t.receiptId), check("receipt_lines_chk", sql`${t.qty} > 0 and ${t.costIrrMinor} >= 0`)],
);

export const fulfillmentClaims = pgTable(
  "fulfillment_claims",
  {
    id: id(),
    taskId: uuid("task_id").notNull().references(() => fulfillmentTasks.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
    releasedAt: ts("released_at"),
  },
  (t) => [
    // one active claim per task
    uniqueIndex("fulfillment_claims_active_uq").on(t.taskId).where(sql`${t.releasedAt} is null`),
    index("fulfillment_claims_user_idx").on(t.userId),
  ],
);

export const proofsOfDelivery = pgTable(
  "proofs_of_delivery",
  {
    id: id(),
    deliveryId: uuid("delivery_id").notNull().references(() => deliveries.id),
    photoMediaId: uuid("photo_media_id").notNull().references(() => media.id),
    recipientName: text("recipient_name"),
    signedAt: timestamp("signed_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("proofs_of_delivery_delivery_uq").on(t.deliveryId)],
);

// ---- notifications outbox and idempotency -----------------------------------------------
export const notificationsOutbox = pgTable(
  "notifications_outbox",
  {
    id: id(),
    /** email | sms */
    channel: text("channel").notNull(),
    template: text("template").notNull(),
    /** email address or E.164 phone */
    toAddress: text("to_address").notNull(),
    locale: text("locale").notNull().default("en"),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    status: outboxStatus("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    sentAt: ts("sent_at"),
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_outbox_due_idx").on(t.status, t.runAfter),
    uniqueIndex("notifications_outbox_dedupe_uq").on(t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    scope: text("scope").notNull(),
    /** Who owns the key (user id, token id or "anon:<hash>"), so principals cannot collide on a key. */
    principalId: text("principal_id").notNull(),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    statusCode: integer("status_code"),
    response: jsonb("response"),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.principalId, t.key] }), index("idempotency_keys_expires_idx").on(t.expiresAt)],
);

// ---- content: occasion landing pages and static content pages (SHOP-04) ----------------------------
export const contentPages = pgTable(
  "content_pages",
  {
    id: id(),
    /** "occasion" (collection landing page) or "page" (static content). */
    kind: text("kind").notNull(),
    slug: text("slug").notNull(),
    /** {en, sv, fa, tr} */
    title: jsonb("title").notNull().default(sql`'{}'::jsonb`),
    summary: jsonb("summary").notNull().default(sql`'{}'::jsonb`),
    /** Plain text per locale; blank lines separate paragraphs. */
    body: jsonb("body").notNull().default(sql`'{}'::jsonb`),
    heroEmoji: text("hero_emoji"),
    /** Empty = every country. */
    countryCodes: text("country_codes").array().notNull().default(sql`'{}'::text[]`),
    status: text("status").notNull().default("draft"),
    /** Scheduled publishing: live when status = published and publish_at <= now < unpublish_at. */
    publishAt: timestamp("publish_at", { withTimezone: true }),
    unpublishAt: timestamp("unpublish_at", { withTimezone: true }),
    /** "Order by" cut-off shown on occasion pages. */
    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("content_pages_kind_slug_uq").on(t.kind, t.slug),
    check("content_pages_kind_chk", sql`${t.kind} in ('occasion','page')`),
    check("content_pages_status_chk", sql`${t.status} in ('draft','published')`),
    check("content_pages_window_chk", sql`${t.unpublishAt} is null or ${t.publishAt} is null or ${t.unpublishAt} > ${t.publishAt}`),
  ],
);

export const contentPageProducts = pgTable(
  "content_page_products",
  {
    pageId: uuid("page_id").notNull().references(() => contentPages.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => products.id),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.pageId, t.productId] }), index("content_page_products_product_idx").on(t.productId)],
);

// ---- care: support issues (migration 0008_care) ---------------------------------------------------------
export const careIssues = pgTable(
  "care_issues",
  {
    id: id(),
    /** Human reference, e.g. CI-1A2B3C4D */
    ref: text("ref").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    deliveryId: uuid("delivery_id").references(() => deliveries.id),
    orderItemId: uuid("order_item_id").references(() => orderItems.id),
    /** wrong_item | damaged | missing | late | quality | other */
    category: text("category").notNull(),
    /** open | in_progress | resolved */
    status: text("status").notNull().default("open"),
    subject: text("subject").notNull(),
    assigneeId: uuid("assignee_id").references(() => users.id),
    /** refund | no_action | other, set when resolved. */
    resolution: text("resolution"),
    resolutionNote: text("resolution_note"),
    resolutionKey: text("resolution_key"),
    refundId: uuid("refund_id").references(() => refunds.id),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: ts("resolved_at"),
    /** Client key for creation: the same (user, key) returns the same issue. */
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("care_issues_ref_uq").on(t.ref),
    uniqueIndex("care_issues_user_idem_uq").on(t.userId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index("care_issues_user_idx").on(t.userId, t.createdAt),
    index("care_issues_status_idx").on(t.status, t.createdAt),
    index("care_issues_order_idx").on(t.orderId),
    check("care_issues_status_chk", sql`${t.status} in ('open','in_progress','resolved')`),
    check("care_issues_category_chk", sql`${t.category} in ('wrong_item','damaged','missing','late','quality','other')`),
    check("care_issues_resolution_chk", sql`${t.resolution} is null or ${t.resolution} in ('refund','no_action','other')`),
  ],
);

export const careMessages = pgTable(
  "care_messages",
  {
    id: id(),
    issueId: uuid("issue_id").notNull().references(() => careIssues.id),
    /** buyer | staff */
    authorKind: text("author_kind").notNull(),
    authorId: uuid("author_id").references(() => users.id),
    body: text("body").notNull(),
    /** Evidence photo URLs (https). */
    attachments: jsonb("attachments").notNull().default(sql`'[]'::jsonb`),
    /** Internal notes are never shown to the buyer. */
    internal: boolean("internal").notNull().default(false),
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
  },
  (t) => [
    index("care_messages_issue_idx").on(t.issueId, t.createdAt),
    uniqueIndex("care_messages_idem_uq").on(t.issueId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    check("care_messages_author_chk", sql`${t.authorKind} in ('buyer','staff')`),
  ],
);

// ---- alerts engine (migration 0009_alerts) ---------------------------------------------------------------
export const alerts = pgTable(
  "alerts",
  {
    id: id(),
    /** order_stuck | refund_stuck | care_refund_failed | payment_orphan | trial_balance | care_open_too_long */
    rule: text("rule").notNull(),
    /** info | warn | critical */
    severity: text("severity").notNull(),
    /** One open alert per key: the evaluation job updates it instead of creating another. */
    dedupKey: text("dedup_key").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    title: text("title").notNull(),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    /** open | acknowledged | snoozed | resolved */
    status: text("status").notNull().default("open"),
    snoozedUntil: ts("snoozed_until"),
    ackedBy: uuid("acked_by").references(() => users.id),
    ackedAt: ts("acked_at"),
    /** manual (staff fixed it) | wont_fix (dismissed until the entity changes) | auto (the condition cleared) */
    resolution: text("resolution"),
    /** Version of the entity at the last evaluation (state, updated_at, ...); a wont_fix dismissal holds until it differs. */
    fingerprint: text("fingerprint").notNull().default(""),
    resolutionNote: text("resolution_note"),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: ts("resolved_at"),
    occurrences: integer("occurrences").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("alerts_open_dedup_uq").on(t.dedupKey).where(sql`${t.status} <> 'resolved'`),
    index("alerts_status_idx").on(t.status, t.severity, t.lastSeenAt),
    index("alerts_rule_idx").on(t.rule, t.status),
    check("alerts_status_chk", sql`${t.status} in ('open','acknowledged','snoozed','resolved')`),
    check("alerts_severity_chk", sql`${t.severity} in ('info','warn','critical')`),
    check("alerts_resolution_chk", sql`${t.resolution} is null or ${t.resolution} in ('manual','auto','wont_fix')`),
  ],
);

// ---- Subscriptions (recurring orders) ----

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    recipientId: uuid("recipient_id").notNull().references(() => recipients.id),
    addressId: uuid("address_id").notNull().references(() => addresses.id),
    windowId: uuid("window_id").references(() => deliveryWindows.id),
    /** weekly | biweekly | monthly */
    cadence: text("cadence").notNull(),
    /** active | paused | cancelled */
    status: text("status").notNull().default("active"),
    /** Next delivery date (YYYY-MM-DD) that has no cycle row yet. */
    nextDate: date("next_date").notNull(),
    giftMessage: text("gift_message"),
    substitutionRule: substitutionRule("substitution_rule").notNull().default("best_match"),
    /** Reserved: a subscription on a package plan (wired in a later story). */
    packagePlanId: uuid("package_plan_id").references(() => packagePlans.id),
    idempotencyKey: text("idempotency_key"),
    pausedAt: ts("paused_at"),
    /** buyer | ops | system; a buyer can only resume their own pause. */
    pausedBy: text("paused_by"),
    /** Free text for ops, 'failures' for the automatic pause after repeated failed cycles. */
    pauseReason: text("pause_reason"),
    cancelledAt: ts("cancelled_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("subscriptions_user_idx").on(t.userId, t.status),
    index("subscriptions_due_idx").on(t.status, t.nextDate),
    uniqueIndex("subscriptions_idem_uq").on(t.userId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    check("subscriptions_cadence_chk", sql`${t.cadence} in ('weekly','biweekly','monthly')`),
    check("subscriptions_status_chk", sql`${t.status} in ('active','paused','cancelled')`),
    check("subscriptions_paused_by_chk", sql`${t.pausedBy} in ('buyer','ops','system')`),
  ],
);

export const subscriptionItems = pgTable(
  "subscription_items",
  {
    id: id(),
    subscriptionId: uuid("subscription_id").notNull().references(() => subscriptions.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull().references(() => productVariants.id),
    qty: integer("qty").notNull(),
  },
  (t) => [
    uniqueIndex("subscription_items_uq").on(t.subscriptionId, t.variantId),
    check("subscription_items_qty_chk", sql`${t.qty} > 0`),
  ],
);

export const subscriptionCycles = pgTable(
  "subscription_cycles",
  {
    id: id(),
    subscriptionId: uuid("subscription_id").notNull().references(() => subscriptions.id),
    cycleDate: date("cycle_date").notNull(),
    /** pending | processing | ordered | skipped | failed | blocked */
    status: text("status").notNull().default("pending"),
    orderId: uuid("order_id").references(() => orders.id),
    cartId: uuid("cart_id").references(() => carts.id),
    /** captured | awaiting_payment */
    paymentState: text("payment_state"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    attempts: integer("attempts").notNull().default(0),
    claimedAt: ts("claimed_at"),
    skipKey: text("skip_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("subscription_cycles_uq").on(t.subscriptionId, t.cycleDate),
    check(
      "subscription_cycles_status_chk",
      sql`${t.status} in ('pending','processing','ordered','skipped','failed','blocked')`,
    ),
  ],
);

/** Internal staff/agent notes on an order. Never shown to buyers. */
export const orderNotes = pgTable(
  "order_notes",
  {
    id: id(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    body: text("body").notNull(),
    /** staff user id, or the API token id when an agent wrote it (no FK: tokens are not users). */
    authorId: text("author_id"),
    authorType: text("author_type").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("order_notes_order_idx").on(t.orderId, t.createdAt), uniqueIndex("order_notes_idem_uq").on(t.orderId, t.authorId, t.idempotencyKey)],
);

/** Money actions an agent proposes and a human approves. Never moves money until approved. */
export const proposals = pgTable(
  "proposals",
  {
    id: id(),
    /** refund (credit waits for the wallet story) */
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    /** pending | approved | rejected | executed | failed */
    status: text("status").notNull().default("pending"),
    proposedByType: text("proposed_by_type").notNull(),
    proposedById: text("proposed_by_id").notNull(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
    /** Outcome of executing the approved proposal (refund id and state, or the error). */
    result: jsonb("result"),
    /** Client key for proposing: the same (proposer, key) returns the same proposal. */
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("proposals_proposer_idem_uq").on(t.proposedById, t.idempotencyKey),
    index("proposals_status_idx").on(t.status, t.createdAt),
    check("proposals_kind_chk", sql`${t.kind} in ('refund','credit')`),
    check("proposals_status_chk", sql`${t.status} in ('pending','approved','rejected','executed','failed')`),
  ],
);

// ---- wallet (per buyer per currency; liability account 2000; balance kept in sync under a row lock) ----
export const wallets = pgTable(
  "wallets",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    currency: currency(),
    balanceMinor: money("balance_minor").default(sql`0`),
    /** The part of the balance that is unexpired promotional credit (spent first, expires). */
    promoMinor: money("promo_minor").default(sql`0`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("wallets_user_currency_uq").on(t.userId, t.currency),
    currencyChk("wallets", t.currency),
    check("wallets_balance_chk", sql`${t.balanceMinor} >= 0`),
    check("wallets_promo_chk", sql`${t.promoMinor} >= 0 and ${t.promoMinor} <= ${t.balanceMinor}`),
  ],
);

/** Append-only (trigger). `amountMinor` is signed; `promoPartMinor` is the signed promo share of it. */
export const walletTransactions = pgTable(
  "wallet_transactions",
  {
    id: id(),
    walletId: uuid("wallet_id").notNull().references(() => wallets.id),
    kind: text("kind").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    promoPartMinor: bigint("promo_part_minor", { mode: "bigint" }).notNull().default(sql`0`),
    balanceAfterMinor: money("balance_after_minor"),
    /** Spend/refund of promo credit: [{expiresAt, amountMinor}] so a refund returns promo with its original expiry. */
    promoLots: jsonb("promo_lots").$type<{ expiresAt: string; amountMinor: string }[]>(),
    orderId: uuid("order_id").references(() => orders.id),
    careIssueId: uuid("care_issue_id"),
    proposalId: uuid("proposal_id"),
    topupId: uuid("topup_id"),
    refundId: uuid("refund_id"),
    createdBy: uuid("created_by").references(() => users.id),
    reason: text("reason"),
    /** Idempotency: one transaction per posting key. */
    postingKey: text("posting_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("wallet_tx_posting_uq").on(t.postingKey),
    uniqueIndex("wallet_tx_proposal_uq").on(t.proposalId).where(sql`${t.proposalId} is not null`),
    index("wallet_tx_wallet_idx").on(t.walletId, t.createdAt),
    index("wallet_tx_order_idx").on(t.orderId),
    check(
      "wallet_tx_kind_chk",
      sql`${t.kind} in ('topup','spend','refund','credit','promo_credit','promo_expiry')`,
    ),
    check("wallet_tx_amount_chk", sql`${t.amountMinor} <> 0`),
  ],
);

export const walletPromoLots = pgTable(
  "wallet_promo_lots",
  {
    id: id(),
    walletId: uuid("wallet_id").notNull().references(() => wallets.id),
    amountMinor: money("amount_minor"),
    remainingMinor: money("remaining_minor"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    expired: boolean("expired").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("wallet_lots_due_idx").on(t.expiresAt).where(sql`not ${t.expired}`),
    index("wallet_lots_wallet_idx").on(t.walletId),
    check("wallet_lots_chk", sql`${t.amountMinor} > 0 and ${t.remainingMinor} >= 0 and ${t.remainingMinor} <= ${t.amountMinor}`),
  ],
);

/** A buyer's wallet top-up through a payment rail; credited once, when the provider reports the capture. */
export const walletTopups = pgTable(
  "wallet_topups",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    currency: currency(),
    amountMinor: money("amount_minor"),
    rail: paymentRail("rail").notNull(),
    state: text("state").notNull().default("created"),
    providerId: text("provider_id"),
    providerPaymentId: text("provider_payment_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("wallet_topups_idem_uq").on(t.userId, t.idempotencyKey),
    uniqueIndex("wallet_topups_provider_uq").on(t.rail, t.providerId).where(sql`${t.providerId} is not null`),
    uniqueIndex("wallet_topups_pay_uq").on(t.rail, t.providerPaymentId).where(sql`${t.providerPaymentId} is not null`),
    index("wallet_topups_user_idx").on(t.userId, t.createdAt),
    currencyChk("wallet_topups", t.currency),
    check("wallet_topups_amount_chk", sql`${t.amountMinor} > 0`),
    check("wallet_topups_state_chk", sql`${t.state} in ('created','credited','failed')`),
  ],
);

/**
 * A stablecoin hosted invoice (crypto rail). One per payment intent or wallet top-up. `received_minor` is the
 * provider-reported total received (cumulative, in the fiat currency's minor units); `credited_minor` is how much of it
 * we have already booked (capture or wallet credit), so a repeated observation never books twice.
 */
export const cryptoInvoices = pgTable(
  "crypto_invoices",
  {
    id: id(),
    providerId: text("provider_id").notNull(),
    intentId: uuid("intent_id").references(() => paymentIntents.id),
    topupId: uuid("topup_id").references(() => walletTopups.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    currency: currency(),
    amountMinor: money("amount_minor"),
    asset: text("asset").notNull(),
    network: text("network").notNull(),
    address: text("address").notNull(),
    hostedUrl: text("hosted_url").notNull(),
    assetAmount: text("asset_amount").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    state: text("state").notNull().default("open"),
    receivedMinor: bigint("received_minor", { mode: "bigint" }).notNull().default(sql`0`),
    creditedMinor: bigint("credited_minor", { mode: "bigint" }).notNull().default(sql`0`),
    /** Money that arrived outside the happy path (under, over, late): drives the alert rules. */
    anomaly: text("anomaly"),
    anomalyMinor: bigint("anomaly_minor", { mode: "bigint" }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("crypto_invoices_provider_uq").on(t.providerId),
    index("crypto_invoices_open_idx").on(t.state, t.expiresAt),
    currencyChk("crypto_invoices", t.currency),
    check("crypto_invoices_state_chk", sql`${t.state} in ('open','paid','underpaid','overpaid','expired')`),
    check("crypto_invoices_link_chk", sql`(${t.intentId} is not null) <> (${t.topupId} is not null)`),
    check("crypto_invoices_amount_chk", sql`${t.amountMinor} > 0 and ${t.receivedMinor} >= 0 and ${t.creditedMinor} >= 0`),
  ],
);

// ---- finance controls: reconciliation runs, period close, manual journal entries (migration 0014) ----
export const reconciliationRuns = pgTable(
  "reconciliation_runs",
  {
    id: id(),
    status: text("status").notNull(),
    /** "cron" (worker) or "manual" (run_reconciliation). */
    trigger: text("trigger").notNull().default("manual"),
    /** Per-check results: [{ check, currency, expectedMinor, actualMinor, diffMinor, ok, detail }]. */
    checks: jsonb("checks").notNull(),
    mismatches: integer("mismatches").notNull().default(0),
    startedBy: uuid("started_by"),
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("reconciliation_runs_idem_uq").on(t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index("reconciliation_runs_created_idx").on(t.createdAt),
    check("reconciliation_runs_status_chk", sql`${t.status} in ('ok','mismatch')`),
  ],
);

/** Entries dated on or before the latest `period_end` cannot be inserted (trigger on journal_entries). Rows are never changed. */
export const closedPeriods = pgTable(
  "closed_periods",
  {
    id: id(),
    periodEnd: date("period_end").notNull(),
    note: text("note"),
    closedBy: uuid("closed_by").notNull(),
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("closed_periods_end_uq").on(t.periodEnd), uniqueIndex("closed_periods_idem_uq").on(t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`)],
);

export const manualEntries = pgTable(
  "manual_entries",
  {
    id: id(),
    state: text("state").notNull().default("pending"),
    currency: currency(),
    memo: text("memo").notNull(),
    /** [{ account, debitMinor?, creditMinor? }] as strings of integers. */
    lines: jsonb("lines").notNull(),
    totalMinor: money("total_minor"),
    /** The principal that proposed it (user id, or the token id for an API token). */
    proposedBy: uuid("proposed_by").notNull(),
    /** The human owner of the proposer: the user itself, or the creator at the root of the token chain. The two-person rule compares against this. */
    proposedByUser: uuid("proposed_by_user").notNull(),
    approvedBy: uuid("approved_by"),
    rejectedBy: uuid("rejected_by"),
    entryId: uuid("entry_id").references(() => journalEntries.id),
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("manual_entries_idem_uq").on(t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index("manual_entries_state_idx").on(t.state, t.createdAt),
    currencyChk("manual_entries", t.currency),
    check("manual_entries_state_chk", sql`${t.state} in ('pending','posted','rejected')`),
    check("manual_entries_total_chk", sql`${t.totalMinor} > 0`),
    check("manual_entries_two_person_chk", sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.proposedByUser}`),
    index("manual_entries_owner_idx").on(t.proposedByUser, t.createdAt),
  ],
);

/** A browser Web Push subscription (VAPID). One row per endpoint; a dead endpoint (404/410) is deleted. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);

/** Explicit per-user opt-outs/opt-ins for channel x event. A missing row means the default (email on, push on once subscribed). */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    event: text("event").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.channel, t.event] })],
);

// ============================================================================
// Disputes (chargebacks) and the evidence we attach to them. Opened by a rail
// webhook; the held amount sits in ledger account 1400 until won or lost.
// ============================================================================
export const DISPUTE_STATES = ["open", "evidence_submitted", "won", "lost", "accepted"] as const;
export const DISPUTE_EVIDENCE_KINDS = ["receipt", "pod_photo", "recipient_confirmation", "gift_message", "other"] as const;

export const disputes = pgTable(
  "disputes",
  {
    id: id(),
    rail: paymentRail("rail").notNull(),
    providerDisputeId: text("provider_dispute_id").notNull(),
    paymentId: uuid("payment_id").references(() => payments.id),
    orderId: uuid("order_id").references(() => orders.id),
    currency: currency(),
    amountMinor: money("amount_minor"),
    feeMinor: bigint("fee_minor", { mode: "bigint" }).notNull().default(sql`0`),
    reason: text("reason"),
    state: text("state").notNull().default("open"),
    responseDueAt: ts("response_due_at"),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
    outcome: text("outcome"),
    /** Part of the amount lost on resolution (null until resolved); the rest is released. */
    lostMinor: bigint("lost_minor", { mode: "bigint" }),
    /** Why a person must look: no_payment, currency_mismatch, amount_exceeds_payment, resolution_conflict, unknown_outcome, invalid_outcome_amount. */
    flag: text("flag"),
    raw: jsonb("raw"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("disputes_rail_provider_uq").on(t.rail, t.providerDisputeId),
    index("disputes_state_idx").on(t.state, t.responseDueAt),
    index("disputes_order_idx").on(t.orderId),
    currencyChk("disputes", t.currency),
    check("disputes_state_chk", sql`${t.state} in ('open','evidence_submitted','won','lost','accepted')`),
    check("disputes_amount_chk", sql`${t.amountMinor} > 0 and ${t.feeMinor} >= 0`),
  ],
);

export const disputeEvidence = pgTable(
  "dispute_evidence",
  {
    id: id(),
    disputeId: uuid("dispute_id").notNull().references(() => disputes.id),
    kind: text("kind").notNull(),
    mediaId: uuid("media_id").references(() => media.id),
    note: text("note"),
    createdBy: uuid("created_by").notNull(),
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("dispute_evidence_idem_uq").on(t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index("dispute_evidence_dispute_idx").on(t.disputeId, t.createdAt),
    check("dispute_evidence_kind_chk", sql`${t.kind} in ('receipt','pod_photo','recipient_confirmation','gift_message','other')`),
  ],
);

// ---- reviews and referrals (SHOP-05) ---------------------------------------------------------------------------------

/** One buyer review per delivered delivery. Shown on product pages only once staff or an agent publishes it. */
export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    orderId: uuid("order_id").notNull(),
    deliveryId: uuid("delivery_id").notNull(),
    rating: smallint("rating").notNull(),
    comment: text("comment"),
    /** What the recipient said about it, passed on by the buyer. */
    recipientFeedback: text("recipient_feedback"),
    /** 'pending' until moderated, then 'published' or 'rejected'. */
    state: text("state").notNull().default("pending"),
    idempotencyKey: text("idempotency_key").notNull(),
    moderatedBy: uuid("moderated_by"),
    moderatedAt: ts("moderated_at"),
    moderationNote: text("moderation_note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("reviews_delivery_uq").on(t.deliveryId),
    index("reviews_user_idx").on(t.userId, t.createdAt),
    index("reviews_state_idx").on(t.state, t.createdAt),
    check("reviews_rating_chk", sql`${t.rating} between 1 and 5`),
    check("reviews_state_chk", sql`${t.state} in ('pending','published','rejected')`),
    foreignKey({ name: "reviews_delivery_order_fk", columns: [t.deliveryId, t.orderId], foreignColumns: [deliveries.id, deliveries.orderId] }),
  ],
);

/** A buyer's shareable referral code (one per buyer). */
export const referralCodes = pgTable(
  "referral_codes",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    code: text("code").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("referral_codes_user_uq").on(t.userId), uniqueIndex("referral_codes_code_uq").on(t.code)],
);

/** A referred buyer is claimed by at most one referrer. The reward is credited once, to the referrer's wallet. */
export const referrals = pgTable(
  "referrals",
  {
    id: id(),
    referrerId: uuid("referrer_id").notNull().references(() => users.id),
    referredId: uuid("referred_id").notNull().references(() => users.id),
    code: text("code").notNull(),
    /** 'pending' until the friend's first order is delivered, then 'rewarded'; staff can 'void' a pending one. */
    state: text("state").notNull().default("pending"),
    rewardMinor: bigint("reward_minor", { mode: "bigint" }),
    rewardCurrency: char("reward_currency", { length: 3 }),
    rewardOrderId: uuid("reward_order_id").references(() => orders.id),
    rewardWalletTxId: uuid("reward_wallet_tx_id").references(() => walletTransactions.id),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: createdAt(),
    rewardedAt: ts("rewarded_at"),
    voidedAt: ts("voided_at"),
  },
  (t) => [
    uniqueIndex("referrals_referred_uq").on(t.referredId),
    index("referrals_referrer_idx").on(t.referrerId, t.createdAt),
    check("referrals_state_chk", sql`${t.state} in ('pending','rewarded','void')`),
    check("referrals_self_chk", sql`${t.referrerId} <> ${t.referredId}`),
    check("referrals_reward_chk", sql`(${t.state} <> 'rewarded' or (${t.rewardMinor} is not null and ${t.rewardOrderId} is not null and ${t.rewardWalletTxId} is not null)) and (${t.rewardMinor} is null or ${t.rewardMinor} > 0)`),
  ],
);

/** Normalised searchable text per product (all approved names + slug), rebuilt lazily when a product or translation changes. */
export const productSearchIndex = pgTable("product_search_index", {
  productId: uuid("product_id").primaryKey().references(() => products.id, { onDelete: "cascade" }),
  doc: text("doc").notNull(),
  indexedAt: timestamp("indexed_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Staff-managed synonyms and transliterations (e.g. "apple" = "سیب" = "sib"). Both sides are stored normalised. */
export const searchSynonyms = pgTable(
  "search_synonyms",
  {
    id: id(),
    term: text("term").notNull(),
    alias: text("alias").notNull(),
    kind: text("kind").notNull().default("synonym"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("search_synonyms_pair_uq").on(t.term, t.alias),
    index("search_synonyms_alias_idx").on(t.alias),
    check("search_synonyms_kind_chk", sql`${t.kind} in ('synonym','transliteration')`),
    check("search_synonyms_distinct_chk", sql`${t.term} <> ${t.alias}`),
  ],
);

/** Queries that returned results, counted per country: feeds "popular searches". */
export const searchQueries = pgTable(
  "search_queries",
  {
    countryCode: char("country_code", { length: 2 }).notNull(),
    query: text("query").notNull(),
    hits: integer("hits").notNull().default(1),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.countryCode, t.query] }), index("search_queries_popular_idx").on(t.countryCode, t.hits)],
);

/** "Request a product": what buyers could not find. Staff triage them. */
export const productRequests = pgTable(
  "product_requests",
  {
    id: id(),
    countryCode: char("country_code", { length: 2 }),
    locale: text("locale").notNull().default("en"),
    text: text("text").notNull(),
    details: text("details"),
    contact: text("contact"),
    userId: uuid("user_id").references(() => users.id),
    status: text("status").notNull().default("new"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: createdAt(),
    resolvedAt: ts("resolved_at"),
    /** 'product' (what buyers could not find) or 'contact' (a message from the public contact form; `details` holds it). */
    kind: text("kind").notNull().default("product"),
    quantity: text("quantity"),
    name: text("name"),
    email: text("email"),
    whatsapp: text("whatsapp"),
    source: text("source").notNull().default("search"),
    query: text("query"),
    note: text("note"),
    linkedProductId: uuid("linked_product_id").references(() => products.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("product_requests_idem_uq").on(t.idempotencyKey),
    index("product_requests_status_idx").on(t.status, t.createdAt),
    index("product_requests_kind_idx").on(t.kind, t.createdAt),
    check("product_requests_status_chk", sql`${t.status} in ('new','reviewing','added','declined')`),
    check("product_requests_kind_chk", sql`${t.kind} in ('product','contact')`),
    check("product_requests_source_chk", sql`${t.source} in ('landing','search','chatbot','contact','app')`),
  ],
);

// ---- compliance (cmp-01..03) ------------------------------------------------
/** Admin-imported sanctions list entries (one row per name or alias). */
export const sanctionsEntries = pgTable(
  "sanctions_entries",
  {
    id: id(),
    listName: text("list_name").notNull(),
    name: text("name").notNull(),
    /** Lower-cased, transliterated, punctuation-free form used for matching. */
    normalized: text("normalized").notNull(),
    /** Vowel-less token skeletons (see compliance/match.ts): lets a Persian-script name find its Latin spelling. pg_trgm GIN-indexed. */
    skeleton: text("skeleton").notNull().default(""),
    country: text("country"),
    sourceRef: text("source_ref"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("sanctions_entries_list_idx").on(t.listName, t.active)],
);

/** A screening hit on an order: buyer or recipient name matched a list entry. Reviewed by staff. */
export const screeningChecks = pgTable(
  "screening_checks",
  {
    id: id(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    subjectType: text("subject_type").notNull(),
    subjectName: text("subject_name").notNull(),
    matchedEntryId: uuid("matched_entry_id").references(() => sanctionsEntries.id),
    matchedName: text("matched_name").notNull(),
    listName: text("list_name").notNull(),
    /** 0-100 similarity. */
    score: integer("score").notNull(),
    /** open | cleared | confirmed */
    status: text("status").notNull().default("open"),
    resolvedBy: text("resolved_by"),
    resolvedAt: ts("resolved_at"),
    resolutionNote: text("resolution_note"),
    /** Idempotency-Key of the resolving call: a replay returns the same result. */
    resolutionKey: text("resolution_key"),
    createdAt: createdAt(),
  },
  (t) => [index("screening_checks_status_idx").on(t.status, t.createdAt), index("screening_checks_order_idx").on(t.orderId), check("screening_checks_status_chk", sql`${t.status} in ('open','cleared','confirmed')`)],
);

/** Published versions of the terms, privacy, refund policies and the checkout attestation. */
export const policyVersions = pgTable(
  "policy_versions",
  {
    id: id(),
    /** terms | privacy | refunds | attestation */
    kind: text("kind").notNull(),
    version: text("version").notNull(),
    summary: text("summary"),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("policy_versions_kind_version_uq").on(t.kind, t.version)],
);

/** What a buyer accepted, at which version, and (for the checkout attestation) on which order. */
export const policyAcceptances = pgTable(
  "policy_acceptances",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    kind: text("kind").notNull(),
    version: text("version").notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("policy_acceptances_uq").on(t.userId, t.kind, t.version)],
);

/** Better Auth's database-backed rate limiter (model "rateLimit": key, count, lastRequest in epoch ms). */
export const authRateLimits = pgTable(
  "auth_rate_limits",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    key: text("key").notNull(),
    count: integer("count").notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (t) => [uniqueIndex("auth_rate_limits_key_uq").on(t.key)],
);

/** Sliding-window hits for our own limiters (public confirm endpoints, per-email OTP sends). Pruned on write. */
export const rateLimitHits = pgTable(
  "rate_limit_hits",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    key: text("key").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rate_limit_hits_key_at_idx").on(t.key, t.at)],
);

/** Guest checkout: single-use claim links carried by the guest receipt mail. Only the SHA-256 of the token is stored. */
export const guestClaimTokens = pgTable(
  "guest_claim_tokens",
  {
    id: id(),
    tokenHash: text("token_hash").notNull(),
    /** The guest (anonymous) user whose orders the link moves, and the receipt address it was mailed to. */
    guestUserId: uuid("guest_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    receiptEmail: text("receipt_email").notNull(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("guest_claim_tokens_hash_uq").on(t.tokenHash), index("guest_claim_tokens_guest_idx").on(t.guestUserId)],
);

/**
 * First-party, cookieless shop analytics (no IP or full user agent is stored). `visitor_hash` is a daily-rotating salted hash,
 * `session_id` is derived server-side (same visitor hash, gap under 30 minutes). Pruned after 180 days by the worker.
 */
export const analyticsEvents = pgTable(
  "analytics_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    createdAt: createdAt(),
    visitorHash: text("visitor_hash").notNull(),
    sessionId: text("session_id").notNull(),
    userId: uuid("user_id"),
    /** 'client' = the browser tracker; 'server' = trusted funnel events written by the API (order_placed, paid). */
    source: text("source").notNull().default("client"),
    type: text("type").notNull(),
    name: text("name"),
    path: text("path").notNull(),
    country: char("country", { length: 2 }),
    locale: text("locale"),
    device: text("device").notNull(),
    referrerHost: text("referrer_host"),
    element: jsonb("element").$type<{ label?: string; tag?: string; track?: string; href?: string }>(),
    xPct: real("x_pct"),
    yPct: real("y_pct"),
    docH: integer("doc_h"),
    vw: integer("vw"),
    props: jsonb("props").$type<Record<string, string | number | boolean>>().notNull().default({}),
  },
  (t) => [
    index("analytics_events_created_idx").on(t.createdAt),
    index("analytics_events_path_type_created_idx").on(t.path, t.type, t.createdAt),
    index("analytics_events_session_idx").on(t.sessionId),
    index("analytics_events_visitor_created_idx").on(t.visitorHash, t.createdAt),
    index("analytics_events_user_created_idx").on(t.userId, t.createdAt),
    check("analytics_events_type_chk", sql`${t.type} in ('pageview','click','event')`),
    check("analytics_events_device_chk", sql`${t.device} in ('mobile','tablet','desktop')`),
    check("analytics_events_source_chk", sql`${t.source} in ('client','server')`),
  ],
);
