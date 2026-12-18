import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { closedPeriods, ledgerAccounts, manualEntries, settings } from "@snapremote/db";
import type { ManualEntry } from "@snapremote/schemas";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { isBalanced, type PostingLine } from "../ledger/rules.js";

export const MANUAL_ENTRY_THRESHOLD_KEY = "finance.manual_entry_threshold";
/** Minor units per currency. Default 1000.00 USD. A currency with no threshold always needs a second approver. */
export const DEFAULT_MANUAL_ENTRY_THRESHOLD: Record<string, number> = { USD: 100_000 };

export async function manualEntryThreshold(db: DbExec, currency: string): Promise<bigint | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, MANUAL_ENTRY_THRESHOLD_KEY)).limit(1);
  const map = { ...DEFAULT_MANUAL_ENTRY_THRESHOLD, ...((row?.value as Record<string, number> | undefined) ?? {}) };
  const v = map[currency];
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? BigInt(v) : null;
}

const num = (v: bigint): number => {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ApiError(500, "amount_overflow", "Amount exceeds the safe integer range");
  return Number(v);
};

// ---- period close ------------------------------------------------------------------------------------------------
export type PeriodRow = typeof closedPeriods.$inferSelect;
export const periodDto = (r: PeriodRow) => ({ id: r.id, periodEnd: r.periodEnd, note: r.note, closedBy: r.closedBy, createdAt: r.createdAt.toISOString() });

/**
 * Locks journal entries dated (UTC) on or before `periodEnd`: a DB trigger rejects later inserts. Corrections post with
 * the current date, in the open period (all posting code uses now()). Periods close in order and only once the day is over.
 */
export async function closePeriod(db: DbExec, a: { periodEnd: string; note?: string; actor: Principal; idempotencyKey: string }): Promise<{ period: PeriodRow; replayed: boolean }> {
  const key = `${a.actor.id}:${a.idempotencyKey}`;
  await db.execute(sql`select pg_advisory_xact_lock(hashtext('close-period'))`);
  const [byKey] = await db.select().from(closedPeriods).where(eq(closedPeriods.idempotencyKey, key)).limit(1);
  if (byKey) return { period: byKey, replayed: true };
  const today = new Date().toISOString().slice(0, 10);
  if (a.periodEnd >= today) throw new ApiError(422, "period_not_over", "A period can only be closed after its last day has passed");
  const [last] = await db.select().from(closedPeriods).orderBy(desc(closedPeriods.periodEnd)).limit(1);
  if (last && a.periodEnd <= last.periodEnd) throw new ApiError(409, "period_already_closed", `Entries are already locked through ${last.periodEnd}`);
  const [row] = await db.insert(closedPeriods).values({ periodEnd: a.periodEnd, note: a.note ?? null, closedBy: a.actor.id, idempotencyKey: key }).returning();
  return { period: row!, replayed: false };
}

// ---- manual journal entries --------------------------------------------------------------------------------------
type Line = { account: string; debitMinor?: number | undefined; creditMinor?: number | undefined };
export type ManualRow = typeof manualEntries.$inferSelect;

export function manualDto(r: ManualRow): ManualEntry {
  const lines = (r.lines as { account: string; debitMinor?: string; creditMinor?: string }[]).map((l) => ({
    account: l.account,
    ...(l.debitMinor !== undefined ? { debitMinor: Number(l.debitMinor) } : {}),
    ...(l.creditMinor !== undefined ? { creditMinor: Number(l.creditMinor) } : {}),
  }));
  return {
    id: r.id,
    state: r.state as "pending" | "posted",
    currency: r.currency,
    memo: r.memo,
    lines,
    totalMinor: num(r.totalMinor),
    proposedBy: r.proposedBy,
    approvedBy: r.approvedBy,
    journalEntryId: r.entryId,
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
  };
}

async function post(db: DbExec, row: ManualRow): Promise<string> {
  const stored = row.lines as { account: string; debitMinor?: string; creditMinor?: string }[];
  const lines: PostingLine[] = stored.map((l) => ({
    account: l.account,
    ...(l.debitMinor !== undefined ? { debit: BigInt(l.debitMinor) } : {}),
    ...(l.creditMinor !== undefined ? { credit: BigInt(l.creditMinor) } : {}),
  }));
  const r = await postJournal(db, { postingKey: `manual:${row.id}`, sourceType: "manual_entry", sourceId: row.id, memo: row.memo, currency: row.currency, lines });
  if (!r.entryId) throw new ApiError(409, "already_posted", "Entry is already posted");
  return r.entryId;
}

/** Creates a manual entry. At or below the threshold it posts at once; above it waits for a second finance approver. */
export async function proposeManualEntry(
  db: DbExec,
  a: { currency: string; memo: string; lines: Line[]; actor: Principal; idempotencyKey: string },
): Promise<{ row: ManualRow; replayed: boolean }> {
  const key = `${a.actor.id}:${a.idempotencyKey}`;
  const [prev] = await db.select().from(manualEntries).where(eq(manualEntries.idempotencyKey, key)).limit(1);
  if (prev) return { row: prev, replayed: true };
  const lines: PostingLine[] = a.lines.map((l) => ({ account: l.account, ...(l.debitMinor !== undefined ? { debit: BigInt(l.debitMinor) } : {}), ...(l.creditMinor !== undefined ? { credit: BigInt(l.creditMinor) } : {}) }));
  if (!isBalanced(lines)) throw new ApiError(422, "unbalanced_entry", "Debits must equal credits, and every line must have exactly one positive side");
  const codes = [...new Set(a.lines.map((l) => l.account))];
  const known = await db.select({ code: ledgerAccounts.code }).from(ledgerAccounts).where(and(inArray(ledgerAccounts.code, codes), eq(ledgerAccounts.active, true)));
  const missing = codes.filter((c) => !known.some((k) => k.code === c));
  if (missing.length) throw new ApiError(422, "unknown_account", `Unknown or inactive ledger account: ${missing.join(", ")}`);
  const total = lines.reduce((s, l) => s + (l.debit ?? 0n), 0n);
  const threshold = await manualEntryThreshold(db, a.currency);
  const immediate = threshold !== null && total <= threshold;
  const stored = a.lines.map((l) => ({ account: l.account, ...(l.debitMinor !== undefined ? { debitMinor: String(l.debitMinor) } : {}), ...(l.creditMinor !== undefined ? { creditMinor: String(l.creditMinor) } : {}) }));
  const [row] = await db
    .insert(manualEntries)
    .values({ currency: a.currency, memo: a.memo, lines: stored, totalMinor: total, proposedBy: a.actor.id, idempotencyKey: key })
    .returning();
  if (!immediate) return { row: row!, replayed: false };
  const entryId = await post(db, row!);
  const [done] = await db.update(manualEntries).set({ state: "posted", entryId, decidedAt: new Date() }).where(eq(manualEntries.id, row!.id)).returning();
  return { row: done!, replayed: false };
}

export async function approveManualEntry(db: DbExec, a: { id: string; actor: Principal }): Promise<{ row: ManualRow; replayed: boolean }> {
  const [row] = await db.select().from(manualEntries).where(eq(manualEntries.id, a.id)).for("update").limit(1);
  if (!row) throw new ApiError(404, "not_found", "Manual entry not found");
  if (row.state === "posted") {
    if (row.approvedBy === a.actor.id) return { row, replayed: true };
    throw new ApiError(409, "already_posted", "Entry is already posted");
  }
  if (row.proposedBy === a.actor.id) throw new ApiError(403, "second_approver_required", "A different finance user must approve this entry");
  const entryId = await post(db, row);
  const [done] = await db.update(manualEntries).set({ state: "posted", approvedBy: a.actor.id, entryId, decidedAt: new Date() }).where(eq(manualEntries.id, row.id)).returning();
  return { row: done!, replayed: false };
}
