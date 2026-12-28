import { desc, eq, sql } from "drizzle-orm";
import { reconciliationRuns, type Db } from "@snapremote/db";
import type { ReconciliationCheck } from "@snapremote/schemas";
import { loadThresholds } from "../alerts/engine.js";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";

/** What the payment processor says it holds, per rail and currency (minor units). */
export interface ProcessorBalance {
  rail: string;
  currency: string;
  balanceMinor: bigint;
}
/**
 * Source of processor-held balances (pending + available, incl. funds in transit). The real PayPal/Stripe
 * implementation is not wired yet: until then the default is the ledger-consistent fake below.
 */
export interface ProcessorBalanceSource {
  /** False for the dev/test default: its balances mirror the ledger, so comparing them proves nothing (the check is recorded as skipped). Omitted means real. */
  readonly real?: boolean;
  balances(db: DbExec): Promise<ProcessorBalance[]>;
}

type Row = Record<string, unknown>;
const rowsOf = async <T extends Row>(db: DbExec, q: ReturnType<typeof sql>): Promise<T[]> => (await db.execute(q)).rows as T[];

/** Net debit balance of the given accounts per currency (assets: debit - credit). */
async function ledgerNet(db: DbExec): Promise<Map<string, Map<string, { debit: bigint; credit: bigint }>>> {
  const rows = await rowsOf<{ code: string; currency: string; d: string; c: string }>(
    db,
    sql`select a.code, l.currency, sum(l.debit_minor)::text as d, sum(l.credit_minor)::text as c
      from journal_lines l join ledger_accounts a on a.id = l.account_id group by a.code, l.currency`,
  );
  const out = new Map<string, Map<string, { debit: bigint; credit: bigint }>>();
  for (const r of rows) {
    const m = out.get(r.currency) ?? new Map();
    m.set(r.code, { debit: BigInt(r.d), credit: BigInt(r.c) });
    out.set(r.currency, m);
  }
  return out;
}
const debitNet = (m: Map<string, { debit: bigint; credit: bigint }> | undefined, ...codes: string[]) =>
  codes.reduce((s, c) => s + ((m?.get(c)?.debit ?? 0n) - (m?.get(c)?.credit ?? 0n)), 0n);

/** Dev/test default: reports exactly what the ledger holds in 1005 + 1100, so a run is ok unless the ledger is inconsistent elsewhere. */
export class LedgerConsistentProcessorSource implements ProcessorBalanceSource {
  readonly real = false;
  async balances(db: DbExec): Promise<ProcessorBalance[]> {
    const l = await ledgerNet(db);
    return [...l].map(([currency, m]) => ({ rail: "fake", currency, balanceMinor: debitNet(m, "1005", "1100") })).filter((b) => b.balanceMinor !== 0n);
  }
}

let source: ProcessorBalanceSource = new LedgerConsistentProcessorSource();
export const getProcessorBalanceSource = () => source;
/** Tests and the future real adapter install their own source; pass null to restore the default. */
export function setProcessorBalanceSource(s: ProcessorBalanceSource | null): void {
  source = s ?? new LedgerConsistentProcessorSource();
}

const n = (v: bigint): number => {
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error("amount exceeds the safe integer range");
  return Number(v);
};
function check(c: ReconciliationCheck["check"], currency: string, expected: bigint, actual: bigint, tolerance: bigint, detail: Record<string, unknown> = {}): ReconciliationCheck {
  const diff = actual - expected;
  const abs = diff < 0n ? -diff : diff;
  const ok = abs <= tolerance;
  return { check: c, currency, expectedMinor: n(expected), actualMinor: n(actual), diffMinor: n(diff), ok, status: ok ? "ok" : "mismatch", detail };
}
const skipped = (c: ReconciliationCheck["check"], currency: string, reason: string): ReconciliationCheck => ({ check: c, currency, expectedMinor: 0, actualMinor: 0, diffMinor: 0, ok: true, status: "skipped", detail: { reason } });

/** Pure reads over one consistent snapshot: the caller runs it in a repeatable-read transaction. */
export async function computeChecks(db: DbExec, src: ProcessorBalanceSource, trialBalanceTolerance: bigint): Promise<ReconciliationCheck[]> {
  const ledger = await ledgerNet(db);
  const walletSums = new Map((await rowsOf<{ currency: string; s: string }>(db, sql`select currency, sum(balance_minor)::text as s from wallets group by currency`)).map((r) => [r.currency, BigInt(r.s)]));
  const bad = await rowsOf<{ id: string; user_id: string; currency: string; balance: string; txs: string }>(
    db,
    sql`select w.id, w.user_id, w.currency, w.balance_minor::text as balance, coalesce(sum(t.amount_minor), 0)::text as txs
      from wallets w left join wallet_transactions t on t.wallet_id = w.id group by w.id having w.balance_minor <> coalesce(sum(t.amount_minor), 0)`,
  );
  const proc = await src.balances(db);
  const procByCur = new Map<string, { total: bigint; byRail: Record<string, number> }>();
  for (const p of proc) {
    const e = procByCur.get(p.currency) ?? { total: 0n, byRail: {} };
    e.total += p.balanceMinor;
    e.byRail[p.rail] = (e.byRail[p.rail] ?? 0) + n(p.balanceMinor);
    procByCur.set(p.currency, e);
  }
  const currencies = [...new Set(["EUR", "USD", ...ledger.keys(), ...walletSums.keys(), ...procByCur.keys()])].sort();
  const out: ReconciliationCheck[] = [];
  for (const cur of currencies) {
    const m = ledger.get(cur);
    // Wallet liability 2000 is credit-normal.
    out.push(check("wallet_vs_ledger", cur, -debitNet(m, "2000"), walletSums.get(cur) ?? 0n, 0n, { account: "2000" }));
    const mine = bad.filter((b) => b.currency === cur);
    const drift = mine.reduce((s, b) => s + (BigInt(b.balance) > BigInt(b.txs) ? BigInt(b.balance) - BigInt(b.txs) : BigInt(b.txs) - BigInt(b.balance)), 0n);
    out.push(check("wallet_buyer_sums", cur, 0n, drift, 0n, { wallets: mine.length, sample: mine.slice(0, 20).map((b) => ({ walletId: b.id, userId: b.user_id, balanceMinor: Number(b.balance), transactionsMinor: Number(b.txs) })) }));
    const p = procByCur.get(cur);
    // TODO: also compare treasury (ledger crypto/treasury accounts) with on-chain balances once an on-chain source exists.
    if (src.real === false) out.push(skipped("processor_vs_ledger", cur, "no real processor balance source is installed"));
    else out.push(check("processor_vs_ledger", cur, debitNet(m, "1005", "1100"), p?.total ?? 0n, 0n, { accounts: ["1005", "1100"], byRail: p?.byRail ?? {} }));
    let d = 0n;
    let c = 0n;
    for (const v of m?.values() ?? []) {
      d += v.debit;
      c += v.credit;
    }
    out.push(check("trial_balance", cur, c, d, trialBalanceTolerance, {}));
  }
  return out;
}

export type RunRow = typeof reconciliationRuns.$inferSelect;
export const runDto = (r: RunRow) => ({
  id: r.id,
  status: r.status as "ok" | "mismatch",
  trigger: r.trigger as "cron" | "manual",
  mismatches: r.mismatches,
  checks: r.checks as ReconciliationCheck[],
  createdAt: r.createdAt.toISOString(),
});

/**
 * Runs every check on one repeatable-read snapshot and stores a run row (audited). Idempotent per key.
 * The alerts engine's `reconciliation` rule reads the latest run: call evaluateAlerts afterwards to raise it at once.
 */
export async function runReconciliation(
  db: Db,
  o: { trigger: "cron" | "manual"; actor: Principal | null; idempotencyKey?: string; source?: ProcessorBalanceSource },
): Promise<{ run: RunRow; replayed: boolean }> {
  const key = o.idempotencyKey ? `${o.actor?.id ?? "system"}:${o.idempotencyKey}` : null;
  if (key) {
    const [prev] = await db.select().from(reconciliationRuns).where(eq(reconciliationRuns.idempotencyKey, key)).limit(1);
    if (prev) return { run: prev, replayed: true };
  }
  const byKey = async (d: Pick<DbExec, "select">) => (key ? (await d.select().from(reconciliationRuns).where(eq(reconciliationRuns.idempotencyKey, key)).limit(1))[0] : undefined);
  try {
    return await db.transaction(
    async (tx) => {
      const thresholds = await loadThresholds(tx);
      const checks = await computeChecks(tx, o.source ?? getProcessorBalanceSource(), BigInt(thresholds.trialBalanceToleranceMinor));
      const mismatches = checks.filter((c) => c.status === "mismatch").length;
      const [row] = await tx
        .insert(reconciliationRuns)
        .values({ status: mismatches ? "mismatch" : "ok", trigger: o.trigger, checks, mismatches, startedBy: o.actor?.id ?? null, idempotencyKey: key })
        .onConflictDoNothing()
        .returning();
      // A concurrent run with the same key committed after our snapshot began: abort and replay it from the pool.
      if (!row) throw new ReplayConflict();
      await recordAudit(tx, { actor: o.actor, system: !o.actor, action: "ledger.reconciliation_run", entityType: "reconciliation_run", entityId: row.id, after: { status: row.status, trigger: o.trigger, mismatches } });
      return { run: row, replayed: false };
    },
    { isolationLevel: "repeatable read" },
    );
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (err instanceof ReplayConflict || code === "40001") {
      const prev = await byKey(db);
      if (prev) return { run: prev, replayed: true };
    }
    throw err;
  }
}
class ReplayConflict extends Error {}

export async function latestRun(db: Pick<DbExec, "select">): Promise<RunRow | null> {
  const [r] = await db.select().from(reconciliationRuns).orderBy(desc(reconciliationRuns.createdAt)).limit(1);
  return r ?? null;
}
