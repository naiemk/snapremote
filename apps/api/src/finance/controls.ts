import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { apiTokens, closedPeriods, ledgerAccounts, manualEntries, settings } from "@snapremote/db";
import type { ManualEntry } from "@snapremote/schemas";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { isBalanced, type PostingLine } from "../ledger/rules.js";

export const MANUAL_ENTRY_THRESHOLD_KEY = "finance.manual_entry_threshold";
/** Minor units per currency. Default 1000.00 USD / EUR. A currency with no threshold always needs a second approver. */
export const DEFAULT_MANUAL_ENTRY_THRESHOLD: Record<string, number> = { USD: 100_000, EUR: 100_000 };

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
  // Exclusive: the journal insert trigger takes the shared form, so a close waits for in-flight inserts and later ones see the new period.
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
    state: r.state as "pending" | "posted" | "rejected",
    currency: r.currency,
    memo: r.memo,
    lines,
    totalMinor: num(r.totalMinor),
    proposedBy: r.proposedBy,
    proposedByUser: r.proposedByUser,
    approvedBy: r.approvedBy,
    rejectedBy: r.rejectedBy,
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
  const codes = [...new Set(stored.map((l) => l.account))];
  const active = await db.select({ code: ledgerAccounts.code }).from(ledgerAccounts).where(and(inArray(ledgerAccounts.code, codes), eq(ledgerAccounts.active, true)));
  const gone = codes.filter((c) => !active.some((k) => k.code === c));
  if (gone.length) throw new ApiError(422, "unknown_account", `Unknown or inactive ledger account: ${gone.join(", ")}`);
  const r = await postJournal(db, { postingKey: `manual:${row.id}`, sourceType: "manual_entry", sourceId: row.id, memo: row.memo, currency: row.currency, lines });
  if (!r.entryId) throw new ApiError(409, "already_posted", "Entry is already posted");
  return r.entryId;
}

const MAX_TOKEN_DEPTH = 32;
/**
 * The human accountable for a principal: the user itself, or for an API token the `created_by` at the root of its
 * parent chain. The two-person rule compares approvers against this, so a token cannot launder self-approval.
 */
export async function humanOwner(db: DbExec, p: Principal): Promise<string> {
  if (p.type !== "token") return p.id;
  let id: string | null = p.id;
  for (let depth = 0; id && depth < MAX_TOKEN_DEPTH; depth++) {
    const [t] = await db.select({ createdBy: apiTokens.createdBy, parent: apiTokens.parentTokenId }).from(apiTokens).where(eq(apiTokens.id, id)).limit(1);
    if (!t) break;
    if (t.createdBy) return t.createdBy;
    id = t.parent;
  }
  return p.id; // a token with no human creator is its own owner
}

/**
 * Creates a manual entry. An agent (API token) entry always waits for a human approver. A human entry posts at once only
 * when it and the same owner's other manual entries (posted or pending) in the last 24h, per currency, stay at or below
 * the threshold, so splitting a large entry into small ones does not avoid approval.
 */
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
  const owner = await humanOwner(db, a.actor);
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`manual-entry:${owner}`}))`);
  const threshold = await manualEntryThreshold(db, a.currency);
  let immediate = a.actor.type !== "token" && threshold !== null && total <= threshold;
  if (immediate) {
    const [recent] = await db
      .select({ s: sql<string>`coalesce(sum(${manualEntries.totalMinor}), 0)::text` })
      .from(manualEntries)
      .where(and(eq(manualEntries.proposedByUser, owner), eq(manualEntries.currency, a.currency), inArray(manualEntries.state, ["pending", "posted"]), sql`${manualEntries.createdAt} > now() - interval '24 hours'`));
    immediate = BigInt(recent?.s ?? "0") + total <= threshold!;
  }
  const stored = a.lines.map((l) => ({ account: l.account, ...(l.debitMinor !== undefined ? { debitMinor: String(l.debitMinor) } : {}), ...(l.creditMinor !== undefined ? { creditMinor: String(l.creditMinor) } : {}) }));
  const [row] = await db
    .insert(manualEntries)
    .values({ currency: a.currency, memo: a.memo, lines: stored, totalMinor: total, proposedBy: a.actor.id, proposedByUser: owner, idempotencyKey: key })
    .returning();
  if (!immediate) return { row: row!, replayed: false };
  const entryId = await post(db, row!);
  const [done] = await db.update(manualEntries).set({ state: "posted", entryId, decidedAt: new Date() }).where(eq(manualEntries.id, row!.id)).returning();
  return { row: done!, replayed: false };
}

export async function approveManualEntry(db: DbExec, a: { id: string; actor: Principal }): Promise<{ row: ManualRow; replayed: boolean }> {
  if (a.actor.type === "token") throw new ApiError(403, "human_required", "A person must decide on a manual entry");
  const [row] = await db.select().from(manualEntries).where(eq(manualEntries.id, a.id)).for("update").limit(1);
  if (!row) throw new ApiError(404, "not_found", "Manual entry not found");
  if (row.state === "posted") {
    if (row.approvedBy === a.actor.id) return { row, replayed: true };
    throw new ApiError(409, "already_posted", "Entry is already posted");
  }
  if (row.state === "rejected") throw new ApiError(409, "already_rejected", "Entry was rejected");
  if (row.proposedByUser === a.actor.id || row.proposedBy === a.actor.id) throw new ApiError(403, "second_approver_required", "A different finance user must approve this entry");
  const entryId = await post(db, row);
  const [done] = await db.update(manualEntries).set({ state: "posted", approvedBy: a.actor.id, entryId, decidedAt: new Date() }).where(eq(manualEntries.id, row.id)).returning();
  return { row: done!, replayed: false };
}

export async function rejectManualEntry(db: DbExec, a: { id: string; actor: Principal }): Promise<{ row: ManualRow; replayed: boolean }> {
  if (a.actor.type === "token") throw new ApiError(403, "human_required", "A person must decide on a manual entry");
  const [row] = await db.select().from(manualEntries).where(eq(manualEntries.id, a.id)).for("update").limit(1);
  if (!row) throw new ApiError(404, "not_found", "Manual entry not found");
  if (row.state === "rejected") {
    if (row.rejectedBy === a.actor.id) return { row, replayed: true };
    throw new ApiError(409, "already_rejected", "Entry is already rejected");
  }
  if (row.state !== "pending") throw new ApiError(409, "not_pending", "Only a pending entry can be rejected");
  if (row.proposedByUser === a.actor.id || row.proposedBy === a.actor.id) throw new ApiError(403, "second_approver_required", "A different finance user must decide on this entry");
  const [done] = await db.update(manualEntries).set({ state: "rejected", rejectedBy: a.actor.id, decidedAt: new Date() }).where(eq(manualEntries.id, row.id)).returning();
  return { row: done!, replayed: false };
}
