import { rateLimitHits, type Db } from "@snapremote/db";
import { and, eq, gt, sql } from "drizzle-orm";

/**
 * Postgres-backed sliding-window limiter. Records a hit and returns true when fewer than `max` hits
 * for `key` exist in the last `windowMs`; otherwise returns false and records nothing. An advisory
 * lock per key makes check-and-insert atomic across API processes.
 */
export async function consumeWindow(db: Db, key: string, max: number, windowMs: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    const since = new Date(Date.now() - windowMs);
    await tx.delete(rateLimitHits).where(and(eq(rateLimitHits.key, key), sql`${rateLimitHits.at} <= ${since}`));
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(rateLimitHits).where(and(eq(rateLimitHits.key, key), gt(rateLimitHits.at, since)));
    if (n >= max) return false;
    await tx.insert(rateLimitHits).values({ key });
    return true;
  });
}

/** Housekeeping: drop hits older than a day (windows are shorter). */
export async function pruneRateLimitHits(db: Db): Promise<void> {
  await db.delete(rateLimitHits).where(sql`${rateLimitHits.at} < now() - interval '1 day'`);
}
