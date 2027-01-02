import { auditLog, type Db } from "@snapremote/db";
import type { Principal } from "./auth/principal.js";

/** A Db or a transaction handle: anything that can insert. */
export type DbExec = Pick<Db, "select" | "insert" | "update" | "delete" | "execute">;

export interface AuditEntry {
  actor: Principal | null;
  /** True only for an automated actor (jobs): writes actor_type 'system'. Otherwise a null actor stays null. */
  system?: boolean;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}

/** A delegated token's row names the staff user it acts for, inside the audit data. */
function withOnBehalf(after: unknown, onBehalfOf: string | undefined): unknown {
  if (!onBehalfOf) return after === undefined ? null : JSON.parse(JSON.stringify(after));
  const data = after === undefined ? {} : JSON.parse(JSON.stringify(after));
  return data && typeof data === "object" && !Array.isArray(data) ? { ...data, onBehalfOf } : { value: data, onBehalfOf };
}

export async function recordAudit(db: DbExec, e: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    actorId: e.actor?.id ?? null,
    actorType: e.actor?.type ?? (e.system ? "system" : null),
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    before: e.before === undefined ? null : JSON.parse(JSON.stringify(e.before)),
    after: withOnBehalf(e.after, e.actor?.onBehalfOf),
  });
}
