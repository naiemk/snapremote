import { users } from "@snapremote/db";
import { eq } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";

/**
 * Refuses work for an erased account. Takes a shared row lock on the user until the caller's transaction ends, so an
 * erasure (which locks the same row FOR UPDATE and then re-checks its blockers) cannot interleave with a new order or a
 * wallet credit: either the erase waits and sees the new row, or this call sees the account as already erased.
 * Must run inside a transaction.
 */
export async function assertAccountLive(tx: DbExec, userId: string): Promise<void> {
  const [u] = await tx.select({ anonymisedAt: users.anonymisedAt }).from(users).where(eq(users.id, userId)).for("share").limit(1);
  if (u?.anonymisedAt) throw new ApiError(409, "account_erased", "This account has been erased");
}
