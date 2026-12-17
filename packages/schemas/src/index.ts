import { z } from "zod";

// ---- route registry -------------------------------------------------------
// One definition per endpoint; REST (Fastify) and MCP tools are both generated from it later.
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RouteDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly input: I;
  readonly output: O;
  /** Token scope required, e.g. "countries:read". "public" for unauthenticated routes. */
  readonly scope: string;
  /** Stable tool/operation name (snake_case). Derived from method + path when omitted. */
  readonly name?: string;
}

/** Derives a tool name: GET /v1/admin/tokens/:id -> get_admin_tokens_by_id. */
export function routeName(def: Pick<RouteDef, "method" | "path" | "name">): string {
  if (def.name) return def.name;
  const parts = def.path
    .split("/")
    .filter((p) => p && !/^v\d+$/.test(p))
    .map((p) => (p.startsWith(":") ? `by_${p.slice(1)}` : p.replace(/[^a-zA-Z0-9]+/g, "_")));
  return [def.method.toLowerCase(), ...parts].join("_");
}

export function defineRoute<I extends z.ZodType, O extends z.ZodType>(def: RouteDef<I, O>): RouteDef<I, O> {
  return def;
}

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
  "catalog:read",
  "catalog:write",
  "media:write",
  "pricing:read",
  "pricing:propose",
  "pricing:publish",
  "fulfillment:read",
  "fulfillment:write",
  "vendors:write",
  "orders:read",
  "orders:write",
  "customers:read",
  "finance:read",
  "payments:read",
  "payments:refund",
  "ledger:read",
  "alerts:read",
  "alerts:write",
  "notifications:read",
  "notifications:write",
  "reports:read",
  "audit:read",
  "staff:manage",
  "tokens:manage",
] as const;
export type Scope = (typeof ALL_SCOPES)[number];
export const scopeSchema = z.enum(ALL_SCOPES);

/** Scopes that API tokens can never hold: human-only administration. */
export const HUMAN_ONLY_SCOPES: readonly Scope[] = ["staff:manage"];

/** Role -> permission map. Code, not data: change it in review. */
export const ROLE_PERMISSIONS: Record<StaffRoleName, readonly Scope[]> = {
  admin: ALL_SCOPES,
  ops: [
    "countries:read", "catalog:read", "catalog:write", "media:write", "fulfillment:read", "fulfillment:write",
    "vendors:write", "orders:read", "orders:write", "customers:read", "alerts:read", "alerts:write", "notifications:read", "notifications:write", "reports:read", "payments:read",
  ],
  finance: ["countries:read", "pricing:read", "pricing:propose", "pricing:publish", "finance:read", "payments:read", "payments:refund", "ledger:read", "orders:read", "reports:read", "audit:read"],
  support: ["countries:read", "orders:read", "customers:read", "alerts:read", "fulfillment:read", "notifications:read", "payments:read"],
};

export function scopesForRoles(roles: readonly string[]): Scope[] {
  const out = new Set<Scope>();
  for (const r of roles) for (const s of ROLE_PERMISSIONS[r as StaffRoleName] ?? []) out.add(s);
  return [...out];
}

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
export * from "./commerce.js";
export * from "./notifications.js";
export * from "./payments.js";
