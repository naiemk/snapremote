import { dailyOpsReportRoute, exportReportRoute, pnlReportRoute, queryMetricRoute } from "@snapremote/schemas";
import { alerts, careIssues, deliveries, orders, refunds, type Db } from "@snapremote/db";
import { and, eq, gte, lt, ne, notInArray, sql } from "drizzle-orm";
import { implement, type RouteImpl } from "../registry.js";
import type { Conn } from "../payments/service.js";
import { balanceSheetCsv, pnlByMonthCsv, salesRegisterCsv, trialBalanceCsv, walletLiabilityCsv } from "../metrics/exports.js";
import { metricSeries, validateRange } from "../metrics/index.js";
import { cfoReport } from "./cfo.js";
import { num } from "./payments.js";

const DAY_MS = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);

async function opsDay(c: Db, day: string, todayStr: string) {
  const from = dayStart(day);
  const to = new Date(from.getTime() + DAY_MS);
  const byState = await c
    .select({ state: orders.state, n: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(gte(orders.placedAt, from), lt(orders.placedAt, to)))
    .groupBy(orders.state)
    .orderBy(orders.state);
  const due = await c
    .select({ state: deliveries.state, n: sql<number>`count(*)::int` })
    .from(deliveries)
    .where(eq(deliveries.deliveryDate, day))
    .groupBy(deliveries.state);
  const sum = (f: (s: string) => boolean) => due.filter((r) => f(r.state)).reduce((a, r) => a + r.n, 0);
  const rf = await c
    .select({ currency: refunds.currency, n: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
    .from(refunds)
    .where(and(gte(refunds.createdAt, from), lt(refunds.createdAt, to), ne(refunds.state, "failed")))
    .groupBy(refunds.currency)
    .orderBy(refunds.currency);
  return {
    date: day,
    ordersByState: byState.map((r) => ({ state: r.state, count: r.n })),
    deliveriesDue: sum((s) => s !== "cancelled"),
    deliveriesDelivered: sum((s) => s === "delivered"),
    deliveriesLate: day < todayStr ? sum((s) => s !== "cancelled" && s !== "delivered") : 0,
    refunds: rf.map((r) => ({ currency: r.currency, count: r.n, amountMinor: num(BigInt(r.amount)) })),
  };
}

export const reportRoutes: RouteImpl[] = [
  implement(dailyOpsReportRoute, {
    tags: ["reports"],
    handler: async ({ db }) => {
      const c = db as unknown as Db;
      const today = isoDay(new Date());
      const yesterday = isoDay(new Date(Date.now() - DAY_MS));
      const [[care], sev] = await Promise.all([
        c.select({ n: sql<number>`count(*)::int` }).from(careIssues).where(ne(careIssues.status, "resolved")).then((r) => [r[0] ?? { n: 0 }] as const),
        c.select({ severity: alerts.severity, n: sql<number>`count(*)::int` }).from(alerts).where(notInArray(alerts.status, ["resolved"])).groupBy(alerts.severity),
      ]);
      const s = (k: string) => sev.find((r) => r.severity === k)?.n ?? 0;
      return {
        generatedAt: new Date().toISOString(),
        today: await opsDay(c, today, today),
        yesterday: await opsDay(c, yesterday, today),
        openCareIssues: care.n,
        openAlerts: { info: s("info"), warn: s("warn"), critical: s("critical") },
      };
    },
  }),

  implement(pnlReportRoute, {
    tags: ["reports"],
    handler: async ({ db, input }) => {
      const r = await cfoReport(db as unknown as Conn, input);
      return {
        from: r.from,
        to: r.to,
        currencies: r.currencies.map((x) => ({
          currency: x.currency,
          revenueMinor: x.totals.grossSalesMinor,
          refundsMinor: x.totals.refundsMinor,
          netRevenueMinor: x.totals.netRevenueMinor,
          paymentFeesMinor: x.totals.paymentFeesMinor,
          openingDeferredRevenueMinor: x.openingDeferredRevenueMinor,
          closingDeferredRevenueMinor: x.closingDeferredRevenueMinor,
        })),
        detail: r.currencies,
      };
    },
  }),

  implement(queryMetricRoute, {
    tags: ["reports"],
    handler: async ({ db, input }) => {
      validateRange(input);
      const rows = await metricSeries(db as unknown as Conn, input.metric, input);
      const points = rows
        .map((r) => ({ date: r.day, currency: r.currency as never, value: r.value }))
        .sort((a, b) => a.date.localeCompare(b.date) || String(a.currency).localeCompare(String(b.currency)));
      const tot = new Map<string | null, number>();
      for (const p of points) tot.set(p.currency, (tot.get(p.currency) ?? 0) + p.value);
      return { metric: input.metric, from: input.from, to: input.to, points, total: [...tot].map(([currency, value]) => ({ currency: currency as never, value })) };
    },
  }),

  implement(exportReportRoute, {
    tags: ["reports"],
    handler: async ({ db, input }) => {
      const c = db as unknown as Conn;
      const o = { from: input.from, to: input.to, asOf: input.asOf, currency: input.currency };
      const body = {
        trial_balance: () => trialBalanceCsv(c, o),
        pnl_by_month: () => pnlByMonthCsv(c, o),
        sales_register: () => salesRegisterCsv(c, o),
        wallet_liability: () => walletLiabilityCsv(c, o),
        balance_sheet: () => balanceSheetCsv(c, o),
      }[input.report];
      const stamp = input.asOf ?? (input.from && input.to ? `${input.from}_${input.to}` : isoDay(new Date()));
      return { report: input.report, filename: `${input.report}-${stamp}.csv`, contentType: "text/csv" as const, csv: await body() };
    },
  }),
];
