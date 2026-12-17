import { and, eq, gte, lt, lte, sql } from "drizzle-orm";
import { accountStatementRoute, trialBalanceRoute } from "@snapremote/schemas";
import { journalEntries, journalLines, ledgerAccounts } from "@snapremote/db";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import type { Conn } from "../payments/service.js";
import { num } from "./payments.js";

const DEBIT_NORMAL = new Set(["asset", "expense"]);

export const ledgerRouteImpls: RouteImpl[] = [
  implement(trialBalanceRoute, {
    tags: ["ledger"],
    handler: async ({ db, input }) => {
      const c = db as unknown as Conn;
      const asOf = input.asOf ? new Date(input.asOf) : new Date();
      const rows = await c
        .select({
          code: ledgerAccounts.code,
          name: ledgerAccounts.name,
          type: ledgerAccounts.type,
          currency: journalLines.currency,
          debit: sql<string>`sum(${journalLines.debitMinor})::text`,
          credit: sql<string>`sum(${journalLines.creditMinor})::text`,
        })
        .from(journalLines)
        .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, journalLines.accountId))
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .where(lte(journalEntries.postedAt, asOf))
        .groupBy(ledgerAccounts.code, ledgerAccounts.name, ledgerAccounts.type, journalLines.currency)
        .orderBy(ledgerAccounts.code, journalLines.currency);
      const totals = new Map<string, { d: bigint; c: bigint }>();
      const accounts = rows.map((r) => {
        const d = BigInt(r.debit);
        const cr = BigInt(r.credit);
        const t = totals.get(r.currency) ?? { d: 0n, c: 0n };
        t.d += d;
        t.c += cr;
        totals.set(r.currency, t);
        return { code: r.code, name: r.name, type: r.type, currency: r.currency, debitMinor: num(d), creditMinor: num(cr) };
      });
      return {
        asOf: asOf.toISOString(),
        accounts,
        totals: [...totals].map(([currency, t]) => ({ currency, debitMinor: num(t.d), creditMinor: num(t.c), balanced: t.d === t.c })),
      };
    },
  }),

  implement(accountStatementRoute, {
    tags: ["ledger"],
    handler: async ({ db, input }) => {
      const c = db as unknown as Conn;
      const [acct] = await c.select().from(ledgerAccounts).where(eq(ledgerAccounts.code, input.code)).limit(1);
      if (!acct) throw new ApiError(404, "not_found", "Ledger account not found");
      const sign = DEBIT_NORMAL.has(acct.type) ? 1n : -1n;
      const from = input.from ? new Date(input.from) : null;
      const to = input.to ? new Date(input.to) : null;
      const base = and(eq(journalLines.accountId, acct.id), eq(journalLines.currency, input.currency));
      let opening = 0n;
      if (from) {
        const [o] = await c
          .select({ net: sql<string>`coalesce(sum(${journalLines.debitMinor} - ${journalLines.creditMinor}), 0)::text` })
          .from(journalLines)
          .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
          .where(and(base, lt(journalEntries.postedAt, from)));
        opening = sign * BigInt(o!.net);
      }
      const conds = [base, from ? gte(journalEntries.postedAt, from) : undefined, to ? lte(journalEntries.postedAt, to) : undefined];
      const rows = await c
        .select({
          entryId: journalEntries.id,
          postedAt: journalEntries.postedAt,
          postingKey: journalEntries.postingKey,
          sourceType: journalEntries.sourceType,
          sourceId: journalEntries.sourceId,
          memo: journalEntries.memo,
          debit: journalLines.debitMinor,
          credit: journalLines.creditMinor,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .where(and(...conds))
        .orderBy(journalEntries.postedAt, journalLines.id)
        .limit(input.limit);
      let bal = opening;
      const lines = rows.map((r) => {
        bal += sign * (r.debit - r.credit);
        return { entryId: r.entryId, postedAt: r.postedAt.toISOString(), postingKey: r.postingKey, sourceType: r.sourceType, sourceId: r.sourceId, memo: r.memo, debitMinor: num(r.debit), creditMinor: num(r.credit), balanceMinor: num(bal) };
      });
      // Closing balance is its own SUM up to `to`, so it stays right when `limit` truncates the lines.
      const [cl] = await c
        .select({ net: sql<string>`coalesce(sum(${journalLines.debitMinor} - ${journalLines.creditMinor}), 0)::text` })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .where(and(base, to ? lte(journalEntries.postedAt, to) : undefined));
      const closing = sign * BigInt(cl!.net);
      return { code: acct.code, name: acct.name, currency: input.currency, openingMinor: num(opening), closingMinor: num(closing), lines };
    },
  }),
];
