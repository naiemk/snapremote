import { dailyOpsReportRoute, pnlReportRoute, queryMetricRoute, type REPORT_METRICS } from "@snapremote/schemas";
import { alerts, careIssues, deliveries, orderEvents, orders, refunds, users, type Db } from "@snapremote/db";
import { and, eq, gte, lt, ne, notInArray, sql, type SQL } from "drizzle-orm";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import type { Conn } from "../payments/service.js";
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

function range(from: string, to: string) {
  const a = dayStart(from);
  const b = dayStart(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || isoDay(a) !== from || isoDay(b) !== to) throw new ApiError(400, "bad_range", "from and to must be valid dates (YYYY-MM-DD)");
  if (b < a) throw new ApiError(400, "bad_range", "to must not be before from");
  if ((b.getTime() - a.getTime()) / DAY_MS + 1 > 366) throw new ApiError(400, "range_too_long", "The range is limited to 366 days");
  return { start: a, end: new Date(b.getTime() + DAY_MS) };
}

type Metric = (typeof REPORT_METRICS)[number];
const dayOf = (col: unknown) => sql<string>`to_char(timezone('UTC', ${col}), 'YYYY-MM-DD')`;

/** Fixed whitelist: each metric is one hand-written query returning (day, currency, value) rows. */
const METRICS: Record<Metric, (c: Db, start: Date, end: Date) => Promise<{ day: string; currency: string | null; value: number }[]>> = {
  orders_placed: async (c, s, e) => {
    const d = dayOf(orders.placedAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.placedAt, s), lt(orders.placedAt, e))).groupBy(d)).map((r) => ({ ...r, currency: null }));
  },
  orders_cancelled: async (c, s, e) => {
    const d = dayOf(orders.updatedAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.state, "cancelled"), gte(orders.updatedAt, s), lt(orders.updatedAt, e))).groupBy(d)).map((r) => ({ ...r, currency: null }));
  },
  deliveries_delivered: async (c, s, e) => {
    const d = dayOf(orderEvents.createdAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(orderEvents).where(and(eq(orderEvents.toState, "delivered"), sql`${orderEvents.deliveryId} is not null`, gte(orderEvents.createdAt, s), lt(orderEvents.createdAt, e))).groupBy(d)).map((r) => ({ ...r, currency: null }));
  },
  care_issues_opened: async (c, s, e) => {
    const d = dayOf(careIssues.createdAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(careIssues).where(and(gte(careIssues.createdAt, s), lt(careIssues.createdAt, e))).groupBy(d)).map((r) => ({ ...r, currency: null }));
  },
  refunds_total_minor: async (c, s, e) => {
    const d = dayOf(refunds.createdAt);
    const rows = await c
      .select({ day: d, currency: refunds.currency, v: sql<string>`sum(${refunds.amountMinor})::text` })
      .from(refunds)
      .where(and(ne(refunds.state, "failed"), gte(refunds.createdAt, s), lt(refunds.createdAt, e)))
      .groupBy(d, refunds.currency);
    return rows.map((r) => ({ day: r.day, currency: r.currency, value: num(BigInt(r.v)) }));
  },
  new_customers: async (c, s, e) => {
    const d = dayOf(users.createdAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(users).where(and(gte(users.createdAt, s), lt(users.createdAt, e))).groupBy(d)).map((r) => ({ ...r, currency: null }));
  },
};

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
      const { start, end } = range(input.from, input.to);
      const rows = await METRICS[input.metric](db as unknown as Db, start, end);
      const points = rows
        .map((r) => ({ date: r.day, currency: r.currency as never, value: r.value }))
        .sort((a, b) => a.date.localeCompare(b.date) || String(a.currency).localeCompare(String(b.currency)));
      const tot = new Map<string | null, number>();
      for (const p of points) tot.set(p.currency, (tot.get(p.currency) ?? 0) + p.value);
      return { metric: input.metric, from: input.from, to: input.to, points, total: [...tot].map(([currency, value]) => ({ currency: currency as never, value })) };
    },
  }),
];
