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

export const staffRoleSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  role: z.enum(["admin", "ops", "catalog", "finance", "fulfiller"]),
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

export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  code: z.string(),
  instance: z.string().optional(),
});
export type Problem = z.infer<typeof problemSchema>;
