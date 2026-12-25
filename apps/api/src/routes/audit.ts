import { hasScope, listAuditLogRoute } from "@snapremote/schemas";
import { auditLog } from "@snapremote/db";
import { and, desc, eq, gte, like, lt, lte, type SQL } from "drizzle-orm";
import { implement, type RouteImpl } from "../registry.js";

/** before/after can hold buyer messages, gift texts or staff emails: a token sees them only with the area's own read scope. */
export const AUDIT_DETAIL_SCOPE: Record<string, string> = {
  country: "countries:read",
  service_area: "areas:read",
  store: "areas:read",
  price_list: "pricing:read",
  product: "catalog:read",
  variant: "catalog:read",
  category: "catalog:read",
  media: "catalog:read",
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

export const auditRoutes: RouteImpl[] = [
  implement(listAuditLogRoute, {
    tags: ["audit"],
    handler: async ({ db, input, principal }) => {
      const conds: SQL[] = [];
      if (input.entityType) conds.push(eq(auditLog.entityType, input.entityType));
      if (input.entityId) conds.push(eq(auditLog.entityId, input.entityId));
      if (input.actorId) conds.push(eq(auditLog.actorId, input.actorId));
      if (input.action) conds.push(input.action.endsWith("*") ? like(auditLog.action, `${escapeLike(input.action.slice(0, -1))}%`) : eq(auditLog.action, input.action));
      if (input.beforeId) conds.push(lt(auditLog.id, BigInt(input.beforeId)));
      if (input.from) conds.push(gte(auditLog.createdAt, new Date(input.from)));
      if (input.to) conds.push(lte(auditLog.createdAt, new Date(input.to)));
      const rows = await db
        .select()
        .from(auditLog)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(auditLog.id))
        .limit(input.limit)
        .offset(input.offset);
      const detail = (entityType: string) => {
        if (principal?.type !== "token") return true;
        const need = AUDIT_DETAIL_SCOPE[entityType];
        return !!need && hasScope(principal.scopes, need);
      };
      return {
        entries: rows.map((r) => ({
          id: String(r.id),
          actorId: r.actorId,
          actorType: r.actorType,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          before: detail(r.entityType) ? (r.before ?? null) : null,
          after: detail(r.entityType) ? (r.after ?? null) : null,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),
];
