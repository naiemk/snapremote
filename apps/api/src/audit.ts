import { auditLog, type Db } from "@snapremote/db";
import type { Principal } from "./auth/principal.js";

/** A Db or a transaction handle: anything that can insert. */
export type DbExec = Pick<Db, "select" | "insert" | "update" | "delete" | "execute">;

export interface AuditEntry {
  actor: Principal | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}

export async function recordAudit(db: DbExec, e: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    actorId: e.actor?.id ?? null,
    actorType: e.actor?.type ?? "system",
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    before: e.before === undefined ? null : JSON.parse(JSON.stringify(e.before)),
    after: e.after === undefined ? null : JSON.parse(JSON.stringify(e.after)),
  });
}
