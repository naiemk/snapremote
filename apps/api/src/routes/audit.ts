import { listAuditLogRoute } from "@snapremote/schemas";
import { auditLog } from "@snapremote/db";
import { and, desc, eq, gte, like, lte, type SQL } from "drizzle-orm";
import { implement, type RouteImpl } from "../registry.js";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

export const auditRoutes: RouteImpl[] = [
  implement(listAuditLogRoute, {
    tags: ["audit"],
    handler: async ({ db, input }) => {
      const conds: SQL[] = [];
      if (input.entityType) conds.push(eq(auditLog.entityType, input.entityType));
      if (input.entityId) conds.push(eq(auditLog.entityId, input.entityId));
      if (input.actorId) conds.push(eq(auditLog.actorId, input.actorId));
      if (input.action) conds.push(input.action.endsWith("*") ? like(auditLog.action, `${escapeLike(input.action.slice(0, -1))}%`) : eq(auditLog.action, input.action));
      if (input.from) conds.push(gte(auditLog.createdAt, new Date(input.from)));
      if (input.to) conds.push(lte(auditLog.createdAt, new Date(input.to)));
      const rows = await db
        .select()
        .from(auditLog)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(auditLog.id))
        .limit(input.limit)
        .offset(input.offset);
      return {
        entries: rows.map((r) => ({
          id: String(r.id),
          actorId: r.actorId,
          actorType: r.actorType,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          before: r.before ?? null,
          after: r.after ?? null,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),
];
