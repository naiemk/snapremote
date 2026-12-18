import { z } from "zod";
import { defineRoute } from "./route.js";

const uuid = z.string().uuid();
// Kept in step with STAFF_ROLES in index.ts (importing it here would be a cycle).
const staffRoleNameSchema = z.enum(["admin", "ops", "finance", "support"]);

export const staffDtoSchema = z.object({
  id: uuid,
  email: z.string(),
  name: z.string().nullable(),
  roles: z.array(staffRoleNameSchema),
  twoFactorEnabled: z.boolean(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type StaffDto = z.infer<typeof staffDtoSchema>;

/** Staff administration is human-only (staff:manage can never be minted into a token). */
export const listStaffRoute = defineRoute({
  name: "list_staff",
  method: "GET",
  path: "/v1/admin/staff",
  input: z.object({}),
  output: z.object({ staff: z.array(staffDtoSchema) }),
  scope: "staff:manage",
});
export const createStaffRoute = defineRoute({
  name: "create_staff",
  method: "POST",
  path: "/v1/admin/staff",
  input: z.object({
    email: z.string().email().max(200),
    name: z.string().min(1).max(200).optional(),
    roles: z.array(staffRoleNameSchema).min(1),
    /** Initial password (min 12). The person must enrol TOTP at first sign-in. */
    password: z.string().min(12).max(200),
  }),
  output: staffDtoSchema,
  scope: "staff:manage",
});
export const archiveStaffRoute = defineRoute({
  name: "archive_staff",
  method: "POST",
  path: "/v1/admin/staff/:id/archive",
  input: z.object({ id: uuid }),
  output: staffDtoSchema,
  scope: "staff:manage",
});
