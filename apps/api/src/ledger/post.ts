import { inArray } from "drizzle-orm";
import { journalEntries, journalLines, ledgerAccounts } from "@snapremote/db";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { isBalanced, type Posting } from "./rules.js";

/**
 * The only place that writes journal rows. Call it inside the same transaction as the state change.
 * Idempotent on postingKey: a second call with the same key writes nothing and returns posted=false.
 * The DB enforces balance per currency (deferred trigger), append-only rows and one-sided lines.
 */
export async function postJournal(tx: DbExec, posting: Posting): Promise<{ posted: boolean; entryId: string | null }> {
  if (!isBalanced(posting.lines)) throw new Error(`unbalanced or invalid posting ${posting.postingKey}`);
  const codes = [...new Set(posting.lines.map((l) => l.account))];
  const accts = await tx.select({ id: ledgerAccounts.id, code: ledgerAccounts.code }).from(ledgerAccounts).where(inArray(ledgerAccounts.code, codes));
  const byCode = new Map(accts.map((a) => [a.code, a.id]));
  for (const c of codes) if (!byCode.has(c)) throw new ApiError(500, "ledger_account_missing", `Ledger account ${c} is not configured`);

  const [entry] = await tx
    .insert(journalEntries)
    .values({ postingKey: posting.postingKey, sourceType: posting.sourceType, sourceId: posting.sourceId, memo: posting.memo })
    .onConflictDoNothing({ target: journalEntries.postingKey })
    .returning({ id: journalEntries.id });
  if (!entry) return { posted: false, entryId: null };

  await tx.insert(journalLines).values(
    posting.lines.map((l) => ({
      entryId: entry.id,
      accountId: byCode.get(l.account)!,
      debitMinor: l.debit ?? 0n,
      creditMinor: l.credit ?? 0n,
      currency: posting.currency,
    })),
  );
  return { posted: true, entryId: entry.id };
}

