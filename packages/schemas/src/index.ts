import { z } from "zod";
import { defineRoute } from "./route.js";

export * from "./route.js";

// ---- models ---------------------------------------------------------------
export const userSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  locale: z.enum(["en", "sv", "fa", "tr"]),
  createdAt: z.string().datetime(),
});
export type User = z.infer<typeof userSchema>;

export const STAFF_ROLES = ["admin", "ops", "finance", "support"] as const;
export const staffRoleNameSchema = z.enum(STAFF_ROLES);
export type StaffRoleName = z.infer<typeof staffRoleNameSchema>;

// ---- scopes and RBAC --------------------------------------------------------
/** Every scope a staff role or an API token can hold. "public" and "self" are special (see hasScope). */
export const ALL_SCOPES = [
  "countries:read",
  "countries:write",
  "countries:disable",
  "payments:admin",
  "areas:read",
  "areas:write",
  "catalog:read",
  "catalog:write",
  "media:write",
  "pricing:read",
  "pricing:propose",
  "pricing:publish",
  "fulfillment:read",
  "fulfillment:write",
  "vendors:read",
  "vendors:write",
  "orders:read",
  "orders:write",
  "customers:read",
  "care:read",
  "care:write",
  "requests:read",
  "requests:write",
  "care:refund",
  "finance:read",
  "payments:read",
  "payments:refund",
  "disputes:read",
  "disputes:write",
  "disputes:decide",
  "ledger:read",
  "ledger:write",
  "ledger:approve",
  "ledger:close",
  "alerts:read",
  "alerts:write",
  "alerts:admin",
  "proposals:decide",
  "notifications:read",
  "notifications:write",
  "content:read",
  "content:write",
  "reports:read",
  "reviews:read",
  "reviews:moderate",
  "referrals:read",
  "referrals:write",
  "audit:read",
  "analytics:read",
  "compliance:read",
  "compliance:review",
  "compliance:admin",
  "privacy:process",
  "staff:manage",
  "tokens:manage",
] as const;
export type Scope = (typeof ALL_SCOPES)[number];
export const scopeSchema = z.enum(ALL_SCOPES);

/** Scopes that API tokens can never hold: human-only administration. pricing:publish is NOT here: the owner may issue it to a trusted agent key (2026-12-27). */
export const HUMAN_ONLY_SCOPES: readonly Scope[] = ["staff:manage", "countries:write", "payments:admin", "care:refund", "alerts:admin", "proposals:decide", "ledger:approve", "ledger:close", "disputes:decide", "compliance:review", "compliance:admin", "privacy:process"];

/** Role -> permission map. Code, not data: change it in review. */
export const ROLE_PERMISSIONS: Record<StaffRoleName, readonly Scope[]> = {
  admin: ALL_SCOPES,
  ops: [
    "countries:read", "areas:read", "areas:write", "catalog:read", "catalog:write", "media:write", "fulfillment:read", "fulfillment:write",
    "vendors:read", "vendors:write", "orders:read", "orders:write", "customers:read", "care:read", "care:write", "care:refund", "requests:read", "requests:write", "proposals:decide", "alerts:read", "alerts:write", "notifications:read", "notifications:write", "content:read", "content:write", "reports:read", "payments:read", "disputes:read", "disputes:write", "reviews:read", "reviews:moderate", "referrals:read", "referrals:write", "compliance:read",
  ],
  finance: ["countries:read", "pricing:read", "pricing:propose", "pricing:publish", "finance:read", "payments:read", "payments:refund", "disputes:read", "disputes:write", "disputes:decide", "proposals:decide", "ledger:read", "ledger:write", "ledger:approve", "ledger:close", "orders:read", "reports:read", "audit:read", "alerts:read", "compliance:read"],
  support: ["countries:read", "orders:read", "customers:read", "care:read", "care:write", "requests:read", "requests:write", "alerts:read", "fulfillment:read", "notifications:read", "payments:read", "disputes:read", "reviews:read", "reviews:moderate", "referrals:read"],
};

export function scopesForRoles(roles: readonly string[]): Scope[] {
  const out = new Set<Scope>();
  for (const r of roles) for (const s of ROLE_PERMISSIONS[r as StaffRoleName] ?? []) out.add(s);
  return [...out];
}

/**
 * Routes a guest-checkout (anonymous) session may call, besides the public ones: cart, quote, order, pay, own orders, tracking,
 * a problem report on their own order, and the recipients/addresses a delivery needs. Every other `self` route is account-only
 * and answers 403 `account_required` (wallet, referrals, subscriptions, reviews, account data, notification prefs, push).
 * An allow-list, so a new `self` route is account-only until it is added here.
 */
export const GUEST_ROUTES: ReadonlySet<string> = new Set([
  "whoami",
  "list_recipients", "create_recipient", "get_recipient", "update_recipient", "delete_recipient",
  "create_address", "update_address", "delete_address", "check_address_service_area", "create_address_confirm_link",
  "get_cart", "set_cart_country", "add_cart_delivery", "update_cart_delivery", "remove_cart_delivery",
  "add_cart_item", "update_cart_item", "remove_cart_item", "add_cart_package", "remove_cart_package",
  "quote_checkout", "create_order", "pay_order", "capture_order_payment", "list_orders", "get_order", "cancel_order", "create_tracking_link",
  "create_care_issue", "list_my_care_issues", "get_my_care_issue", "reply_my_care_issue",
  "accept_policies", "list_my_policy_acceptances",
]);

/** "public" needs no principal; "self" needs any authenticated principal; otherwise the scope must be held. */
export function hasScope(held: readonly string[], required: string): boolean {
  if (required === "public" || required === "self") return true;
  return held.includes(required);
}

export const staffRoleSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  role: staffRoleNameSchema,
  createdAt: z.string().datetime(),
});
export type StaffRole = z.infer<typeof staffRoleSchema>;

export const auditLogSchema = z.object({
  id: z.string(),
  actorId: z.string().uuid().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});
export type AuditLog = z.infer<typeof auditLogSchema>;

export const settingSchema = z.object({ key: z.string(), value: z.unknown(), updatedAt: z.string().datetime() });
export type Setting = z.infer<typeof settingSchema>;

export const addressFieldSchema = z.object({
  name: z.string(),
  required: z.boolean(),
  pattern: z.string().optional(),
});
export const addressSchemaSchema = z.object({
  fields: z.array(addressFieldSchema),
  mapPin: z.enum(["none", "recommended", "required"]),
});
export type AddressSchema = z.infer<typeof addressSchemaSchema>;

export const countrySchema = z.object({
  code: z.string().length(2),
  enabled: z.boolean(),
  addressSchema: addressSchemaSchema,
});
export type Country = z.infer<typeof countrySchema>;

// ---- routes ---------------------------------------------------------------
export const listCountriesRoute = defineRoute({
  name: "list_countries",
  method: "GET",
  path: "/v1/countries",
  input: z.object({}),
  output: z.object({ countries: z.array(countrySchema) }),
  scope: "public",
});

export const healthRoute = defineRoute({
  method: "GET",
  path: "/healthz",
  input: z.object({}),
  output: z.object({ status: z.literal("ok"), db: z.literal("up") }),
  scope: "public",
});

export const principalSchema = z.object({
  type: z.enum(["user", "staff", "token"]),
  id: z.string().uuid(),
  email: z.string().nullable(),
  roles: z.array(z.string()),
  scopes: z.array(z.string()),
  /** True for a guest-checkout session. */
  anonymous: z.boolean().optional(),
});
export type PrincipalInfo = z.infer<typeof principalSchema>;

export const whoamiRoute = defineRoute({
  name: "whoami",
  method: "GET",
  path: "/v1/whoami",
  input: z.object({}),
  output: principalSchema,
  scope: "self",
});

export const apiTokenSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(z.string()),
  expiresAt: z.string().datetime().nullable(),
  revokedAt: z.string().datetime().nullable(),
  lastUsedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type ApiToken = z.infer<typeof apiTokenSchema>;

export const createApiTokenRoute = defineRoute({
  name: "create_api_token",
  method: "POST",
  path: "/v1/admin/tokens",
  input: z.object({
    name: z.string().min(1).max(100),
    scopes: z.array(scopeSchema).min(1),
    expiresAt: z.string().datetime().optional(),
  }),
  output: apiTokenSchema.extend({ token: z.string().describe("Shown once; store it now.") }),
  scope: "tokens:manage",
});

export const listApiTokensRoute = defineRoute({
  name: "list_api_tokens",
  method: "GET",
  path: "/v1/admin/tokens",
  input: z.object({}),
  output: z.object({ tokens: z.array(apiTokenSchema) }),
  scope: "tokens:manage",
});

export const revokeApiTokenRoute = defineRoute({
  name: "revoke_api_token",
  method: "DELETE",
  path: "/v1/admin/tokens/:id",
  input: z.object({ id: z.string().uuid() }),
  output: apiTokenSchema,
  scope: "tokens:manage",
});

export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  code: z.string(),
  instance: z.string().optional(),
});
export type Problem = z.infer<typeof problemSchema>;
export * from "./account.js";
export * from "./commerce.js";
export * from "./notifications.js";
export * from "./payments.js";
export * from "./cfo.js";
export * from "./addresses.js";
export * from "./recipients.js";
export * from "./areas.js";
export * from "./cities.js";
export * from "./catalog.js";
export * from "./orders.js";
export * from "./staff.js";
export * from "./care.js";
export * from "./alerts.js";
export * from "./proposals.js";
export * from "./reports.js";
export * from "./content.js";
export * from "./subscriptions.js";
export * from "./wallet.js";
export * from "./crypto.js";
export * from "./fincontrols.js";
export * from "./disputes.js";
export * from "./reviews.js";
export * from "./referrals.js";
export * from "./search.js";
export * from "./requests.js";
export * from "./search-normalize.js";
export * from "./vendors.js";
export * from "./packages.js";
export * from "./compliance.js";
export * from "./audit.js";
export * from "./analytics.js";
export * from "./analytics-scrub.js";
export * from "./regions.js";
