import { z } from "zod";
import { defineRoute } from "./route.js";

const iso = z.string().datetime();

export const auditEntrySchema = z.object({
  id: z.string(),
  actorId: z.string().uuid().nullable(),
  actorType: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  createdAt: iso,
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

/** Read-only view of the append-only audit log, newest first. Filter by entity, actor, action prefix or time. */
export const listAuditLogRoute = defineRoute({
  name: "list_audit_log",
  method: "GET",
  path: "/v1/admin/audit-log",
  input: z.object({
    entityType: z.string().min(1).max(100).optional(),
    entityId: z.string().min(1).max(200).optional(),
    actorId: z.string().uuid().optional(),
    /** Exact action, or a prefix ending in "*", e.g. "price_list.*". */
    action: z.string().min(1).max(100).optional(),
    from: iso.optional(),
    to: iso.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).max(5000).default(0),
    /** Keyset paging: only entries with an id below this one (use the last id of the previous page). */
    beforeId: z.coerce.number().int().positive().optional(),
  }),
  output: z.object({ entries: z.array(auditEntrySchema) }),
  scope: "audit:read",
});
