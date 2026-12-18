import { and, eq, gte, lt, sql } from "drizzle-orm";
import { CFO_MAX_DAYS, cfoDailyReportRoute } from "@snapremote/schemas";
import { deliveries, journalEntries, journalLines, ledgerAccounts, payments, refunds } from "@snapremote/db";
import { divRoundHalfEven } from "@snapremote/money";
import { ApiError } from "../errors.js";
import { ACCOUNT } from "../ledger/rules.js";
import { implement, type RouteImpl } from "../registry.js";
import type { Conn } from "../payments/service.js";
import { num } from "./payments.js";

const DAY_MS = 86_400_000;
const dayOf = (v: unknown) => String(v);

interface Acc {
  gross: bigint;
  refunds: bigint;
  refundsBefore: bigint;
  orders: number;
  cashIn: bigint;
  rails: Map<string, { amount: bigint; n: number }>;
  fees: bigint;
  deferredNet: bigint; // credits - debits on 2010 within the bucket
}
const blank = (): Acc => ({ gross: 0n, refunds: 0n, refundsBefore: 0n, orders: 0, cashIn: 0n, rails: new Map(), fees: 0n, deferredNet: 0n });

function figures(a: Acc) {
  const net = a.gross - a.refunds;
  return {
    grossSalesMinor: num(a.gross),
    refundsMinor: num(a.refunds),
    refundsBeforeDeliveryMinor: num(a.refundsBefore),
    netRevenueMinor: num(net),
    orders: a.orders,
    aovMinor: a.orders > 0 ? num(divRoundHalfEven(net, BigInt(a.orders))) : 0,
    cashInMinor: num(a.cashIn),
    cashInByRail: [...a.rails].sort(([x], [y]) => x.localeCompare(y)).map(([rail, v]) => ({ rail: rail as never, amountMinor: num(v.amount), payments: v.n })),
    paymentFeesMinor: num(a.fees),
  };
}

/**
 * Every figure derives from journal lines (revenue, refunds, fees, deferred) or payments/refunds rows (cash in, pending).
 * An order delivered across two days counts as an order on each day; the range total counts it once.
 */
export const cfoRouteImpls: RouteImpl[] = [
  implement(cfoDailyReportRoute, {
    tags: ["ledger"],
    handler: async ({ db, input }) => {
      const c = db as unknown as Conn;
      const from = new Date(`${input.from}T00:00:00.000Z`);
      const toDay = new Date(`${input.to}T00:00:00.000Z`);
      if (Number.isNaN(from.getTime()) || Number.isNaN(toDay.getTime()) || from.toISOString().slice(0, 10) !== input.from || toDay.toISOString().slice(0, 10) !== input.to)
        throw new ApiError(400, "bad_range", "from and to must be valid dates (YYYY-MM-DD)");
      if (toDay < from) throw new ApiError(400, "bad_range", "to must not be before from");
      if ((toDay.getTime() - from.getTime()) / DAY_MS + 1 > CFO_MAX_DAYS) throw new ApiError(400, "range_too_long", `The range is limited to ${CFO_MAX_DAYS} days`);
      const end = new Date(toDay.getTime() + DAY_MS); // exclusive

      const inRange = and(gte(journalEntries.postedAt, from), lt(journalEntries.postedAt, end));
      const dayExpr = sql<string>`to_char(timezone('UTC', ${journalEntries.postedAt}), 'YYYY-MM-DD')`;
      /** Refunds of orphan captures (payment for an order that can no longer be paid) are not customer refunds. */
      const orphanExpr = sql<boolean>`(${refunds.id} is not null and ${refunds.idempotencyKey} = ${refunds.paymentId}::text || ':orphan:' || ${refunds.paymentId}::text)`;
      const paidDay = sql<string>`to_char(timezone('UTC', ${payments.capturedAt}), 'YYYY-MM-DD')`;

      const lineRows = await c
        .select({
          day: dayExpr,
          currency: journalLines.currency,
          code: ledgerAccounts.code,
          sourceType: journalEntries.sourceType,
          orphan: orphanExpr,
          debit: sql<string>`sum(${journalLines.debitMinor})::text`,
          credit: sql<string>`sum(${journalLines.creditMinor})::text`,
        })
        .from(journalLines)
        .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, journalLines.accountId))
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .leftJoin(refunds, sql`${journalEntries.sourceType} = 'refund' and ${refunds.id}::text = ${journalEntries.sourceId}`)
        .where(inRange)
        .groupBy(dayExpr, journalLines.currency, ledgerAccounts.code, journalEntries.sourceType, orphanExpr);

      const orderRows = await c
        .select({ day: dayExpr, currency: deliveries.currency, n: sql<number>`count(distinct ${deliveries.orderId})::int` })
        .from(journalEntries)
        .innerJoin(deliveries, sql`${deliveries.id}::text = ${journalEntries.sourceId}`)
        .where(and(inRange, eq(journalEntries.sourceType, "delivery")))
        .groupBy(dayExpr, deliveries.currency);
      const orderTotals = await c
        .select({ currency: deliveries.currency, n: sql<number>`count(distinct ${deliveries.orderId})::int` })
        .from(journalEntries)
        .innerJoin(deliveries, sql`${deliveries.id}::text = ${journalEntries.sourceId}`)
        .where(and(inRange, eq(journalEntries.sourceType, "delivery")))
        .groupBy(deliveries.currency);

      const cashRows = await c
        .select({ day: paidDay, currency: payments.currency, rail: payments.rail, amount: sql<string>`sum(${payments.amountMinor})::text`, n: sql<number>`count(*)::int` })
        .from(payments)
        .where(and(gte(payments.capturedAt, from), lt(payments.capturedAt, end)))
        .groupBy(paidDay, payments.currency, payments.rail);

      const openingRows = await c
        .select({ currency: journalLines.currency, net: sql<string>`sum(${journalLines.creditMinor} - ${journalLines.debitMinor})::text` })
        .from(journalLines)
        .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, journalLines.accountId))
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .where(and(eq(ledgerAccounts.code, ACCOUNT.deferredRevenue), lt(journalEntries.postedAt, from)))
        .groupBy(journalLines.currency);

      const pending = await c
        .select({ currency: refunds.currency, count: sql<number>`count(*)::int`, amount: sql<string>`sum(${refunds.amountMinor})::text` })
        .from(refunds)
        .where(eq(refunds.state, "pending"))
        .groupBy(refunds.currency)
        .orderBy(refunds.currency);

      type Cur = { totals: Acc; days: Map<string, Acc>; opening: bigint };
      const curs = new Map<string, Cur>();
      const cur = (k: string) => {
        let v = curs.get(k);
        if (!v) curs.set(k, (v = { totals: blank(), days: new Map(), opening: 0n }));
        return v;
      };
      const both = (k: string, d: string, f: (a: Acc) => void) => {
        const v = cur(k);
        let a = v.days.get(d);
        if (!a) v.days.set(d, (a = blank()));
        f(a);
        f(v.totals);
      };

      for (const r of lineRows) {
        const d = BigInt(r.debit);
        const cr = BigInt(r.credit);
        both(r.currency, dayOf(r.day), (a) => {
          if (r.code === ACCOUNT.productRevenue || r.code === ACCOUNT.deliveryRevenue) a.gross += cr - d;
          else if (r.code === ACCOUNT.refundsAndCredits) a.refunds += d - cr;
          else if (r.code === ACCOUNT.paymentFees) a.fees += d - cr;
          else if (r.code === ACCOUNT.deferredRevenue) {
            a.deferredNet += cr - d;
            if (r.sourceType === "refund" && !r.orphan) a.refundsBefore += d - cr;
          }
        });
      }
      for (const r of orderRows) {
        both(r.currency, dayOf(r.day), () => undefined);
        cur(r.currency).days.get(dayOf(r.day))!.orders = r.n;
      }
      for (const r of orderTotals) cur(r.currency).totals.orders = r.n;
      for (const r of cashRows) {
        const amount = BigInt(r.amount);
        both(r.currency, dayOf(r.day), (a) => {
          a.cashIn += amount;
          const x = a.rails.get(r.rail) ?? { amount: 0n, n: 0 };
          x.amount += amount;
          x.n += r.n;
          a.rails.set(r.rail, x);
        });
      }
      for (const r of openingRows) cur(r.currency).opening = BigInt(r.net);

      const currencies = [...curs.keys()].sort().map((currency) => {
        const v = curs.get(currency)!;
        let bal = v.opening;
        const days = [...v.days.keys()].sort().map((date) => {
          const a = v.days.get(date)!;
          bal += a.deferredNet;
          return { date, ...figures(a), deferredRevenueMinor: num(bal) };
        });
        return { currency, totals: figures(v.totals), openingDeferredRevenueMinor: num(v.opening), closingDeferredRevenueMinor: num(bal), days };
      });
      return {
        from: input.from,
        to: input.to,
        currencies,
        refundsPending: pending.map((p) => ({ currency: p.currency, count: p.count, amountMinor: num(BigInt(p.amount)) })),
      };
    },
  }),
];
