/**
 * The single source of CFO metric definitions (docs/07-finance.md section 6).
 * Everything derives from journal lines (ledger), delivered-order counts, subscriptions and wallets.
 * The dashboard, the report exports and query_metric all call these functions; no other module re-derives a metric.
 * Money is bigint minor units end to end; the route layer converts to JSON numbers.
 */
import { and, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import type { REPORT_METRICS } from "@snapremote/schemas";
import {
  careIssues,
  categories,
  deliveries,
  journalEntries,
  journalLines,
  ledgerAccounts,
  orderEvents,
  orderItems,
  orders,
  productVariants,
  products,
  refunds,
  subscriptionCycles,
  subscriptions,
  users,
} from "@snapremote/db";
import { allocate, divRoundHalfEven, money } from "@snapremote/money";
import { ApiError } from "../errors.js";
import type { Conn } from "../payments/service.js";

export const DAY_MS = 86_400_000;
export const MAX_DAYS = 366;
export type Range = { from: string; to: string };
export type Period = "today" | "wtd" | "mtd" | "qtd" | "ytd" | "custom";
export type CompareMode = "previous" | "last_year" | "none";

// ---- dates ----------------------------------------------------------------------------------
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);
const addDays = (day: string, n: number) => isoDay(new Date(dayStart(day).getTime() + n * DAY_MS));

export function validateRange(r: Range): { start: Date; end: Date } {
  const a = dayStart(r.from);
  const b = dayStart(r.to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || isoDay(a) !== r.from || isoDay(b) !== r.to) throw new ApiError(400, "bad_range", "from and to must be valid dates (YYYY-MM-DD)");
  if (b < a) throw new ApiError(400, "bad_range", "to must not be before from");
  if ((b.getTime() - a.getTime()) / DAY_MS + 1 > MAX_DAYS) throw new ApiError(400, "range_too_long", `The range is limited to ${MAX_DAYS} days`);
  return { start: a, end: new Date(b.getTime() + DAY_MS) };
}

export function daysOf(r: Range): string[] {
  const out: string[] = [];
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Resolve a named period to inclusive UTC days. Weeks start on Monday. */
export function resolvePeriod(period: Period, custom: { from?: string; to?: string }, now: Date): Range {
  const today = isoDay(now);
  const [y, m] = [now.getUTCFullYear(), now.getUTCMonth()];
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "wtd":
      return { from: addDays(today, -((now.getUTCDay() + 6) % 7)), to: today };
    case "mtd":
      return { from: isoDay(new Date(Date.UTC(y, m, 1))), to: today };
    case "qtd":
      return { from: isoDay(new Date(Date.UTC(y, m - (m % 3), 1))), to: today };
    case "ytd":
      return { from: isoDay(new Date(Date.UTC(y, 0, 1))), to: today };
    case "custom":
      if (!custom.from || !custom.to) throw new ApiError(400, "bad_range", "period=custom needs from and to");
      return { from: custom.from, to: custom.to };
  }
}

function minusYear(day: string): string {
  const d = dayStart(day);
  const y = d.getUTCFullYear() - 1;
  const last = new Date(Date.UTC(y, d.getUTCMonth() + 1, 0)).getUTCDate();
  return isoDay(new Date(Date.UTC(y, d.getUTCMonth(), Math.min(d.getUTCDate(), last))));
}

export function compareRange(r: Range, mode: CompareMode): Range | null {
  if (mode === "none") return null;
  if (mode === "last_year") return { from: minusYear(r.from), to: minusYear(r.to) };
  const n = daysOf(r).length;
  const to = addDays(r.from, -1);
  return { from: addDays(to, -(n - 1)), to };
}

// ---- ledger activity --------------------------------------------------------------------------
export type ActivityRow = { day: string; currency: string; code: string; debit: bigint; credit: bigint };

const dayExpr = (col: unknown) => sql<string>`to_char(timezone('UTC', ${col}), 'YYYY-MM-DD')`;

/** Journal activity per UTC day, currency and account code. */
export async function loadActivity(c: Conn, r: Range, currency?: string): Promise<ActivityRow[]> {
  const { start, end } = validateRange(r);
  const d = dayExpr(journalEntries.postedAt);
  const rows = await c
    .select({
      day: d,
      currency: journalLines.currency,
      code: ledgerAccounts.code,
      debit: sql<string>`sum(${journalLines.debitMinor})::text`,
      credit: sql<string>`sum(${journalLines.creditMinor})::text`,
    })
    .from(journalLines)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, journalLines.accountId))
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(gte(journalEntries.postedAt, start), lt(journalEntries.postedAt, end), currency ? eq(journalLines.currency, currency) : undefined))
    .groupBy(d, journalLines.currency, ledgerAccounts.code);
  return rows.map((x) => ({ day: x.day, currency: x.currency, code: x.code, debit: BigInt(x.debit), credit: BigInt(x.credit) }));
}

export type Balance = { code: string; name: string; type: string; currency: string; debit: bigint; credit: bigint };

/** Account balances over everything posted before `before` (exclusive). */
export async function loadBalances(c: Conn, before: Date, currency?: string): Promise<Balance[]> {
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
    .where(and(lt(journalEntries.postedAt, before), currency ? eq(journalLines.currency, currency) : undefined))
    .groupBy(ledgerAccounts.code, ledgerAccounts.name, ledgerAccounts.type, journalLines.currency)
    .orderBy(ledgerAccounts.code, journalLines.currency);
  return rows.map((r) => ({ ...r, debit: BigInt(r.debit), credit: BigInt(r.credit) }));
}

/** Distinct orders with a delivery recognised (delivery journal entry) per day and currency; plus per-currency totals counting an order once. */
export async function loadDeliveredOrders(c: Conn, r: Range, currency?: string) {
  const { start, end } = validateRange(r);
  const d = dayExpr(journalEntries.postedAt);
  const inRange = and(gte(journalEntries.postedAt, start), lt(journalEntries.postedAt, end), eq(journalEntries.sourceType, "delivery"), currency ? eq(deliveries.currency, currency) : undefined);
  const byDay = await c
    .select({ day: d, currency: deliveries.currency, n: sql<number>`count(distinct ${deliveries.orderId})::int` })
    .from(journalEntries)
    .innerJoin(deliveries, sql`${deliveries.id}::text = ${journalEntries.sourceId}`)
    .where(inRange)
    .groupBy(d, deliveries.currency);
  const totals = await c
    .select({ currency: deliveries.currency, n: sql<number>`count(distinct ${deliveries.orderId})::int` })
    .from(journalEntries)
    .innerJoin(deliveries, sql`${deliveries.id}::text = ${journalEntries.sourceId}`)
    .where(inRange)
    .groupBy(deliveries.currency);
  return { byDay, totals };
}

// ---- metric definitions (pure) ------------------------------------------------------------------
export type Financials = {
  orders: number;
  productRevenue: bigint;
  deliveryRevenue: bigint;
  serviceRevenue: bigint;
  discounts: bigint; // positive = discounts given
  refunds: bigint; // positive = refunded after delivery
  netRevenue: bigint;
  vendorCost: bigint; // 5000
  vendorDeliveryFee: bigint; // 5010
  failedPlacements: bigint; // 5020
  fulfillerFees: bigint; // 5030
  cogs: bigint;
  grossMargin: bigint;
  paymentFees: bigint; // 6010
  chargebacks: bigint; // 6015
  notifications: bigint; // 6020
  contribution: bigint; // total, before dividing by orders
  fxRealised: bigint; // 7000, gain positive
};

/** Net (debit - credit) of one account in a set of rows. */
const net = (rows: ActivityRow[], code: string) => rows.filter((x) => x.code === code).reduce((s, x) => s + x.debit - x.credit, 0n);

/**
 * Net revenue = 4000 + 4010 + 4020 - 4100 - 4200 (recognised on delivery); gross margin = net revenue - (5000+5010+5020+5030);
 * contribution = gross margin - (6010 + 6015 + 6020). Rows must be one currency.
 */
export function foldFinancials(rows: ActivityRow[], orders: number): Financials {
  const productRevenue = -net(rows, "4000");
  const deliveryRevenue = -net(rows, "4010");
  const serviceRevenue = -net(rows, "4020");
  const discounts = net(rows, "4100");
  const refundsAfter = net(rows, "4200");
  const netRevenue = productRevenue + deliveryRevenue + serviceRevenue - discounts - refundsAfter;
  const vendorCost = net(rows, "5000");
  const vendorDeliveryFee = net(rows, "5010");
  const failedPlacements = net(rows, "5020");
  const fulfillerFees = net(rows, "5030");
  const cogs = vendorCost + vendorDeliveryFee + failedPlacements + fulfillerFees;
  const grossMargin = netRevenue - cogs;
  const paymentFees = net(rows, "6010");
  const chargebacks = net(rows, "6015");
  const notifications = net(rows, "6020");
  return {
    orders,
    productRevenue,
    deliveryRevenue,
    serviceRevenue,
    discounts,
    refunds: refundsAfter,
    netRevenue,
    vendorCost,
    vendorDeliveryFee,
    failedPlacements,
    fulfillerFees,
    cogs,
    grossMargin,
    paymentFees,
    chargebacks,
    notifications,
    contribution: grossMargin - paymentFees - chargebacks - notifications,
    fxRealised: -net(rows, "7000"),
  };
}

export const perOrder = (total: bigint, orders: number) => (orders > 0 ? divRoundHalfEven(total, BigInt(orders)) : 0n);
/** AOV = net revenue / delivered orders. */
export const aov = (f: Financials) => perOrder(f.netRevenue, f.orders);
/** Contribution per order, half-even. */
export const contributionPerOrder = (f: Financials) => perOrder(f.contribution, f.orders);
/** GM% in basis points (half-even); 0 when there is no revenue. */
export const gmBps = (grossMargin: bigint, netRevenue: bigint) => (netRevenue === 0n ? 0n : divRoundHalfEven(grossMargin * 10_000n, netRevenue));

/** Cash = asset accounts 1000-1100 except 1006 (held funds, shown separately). */
export const HELD_CODE = "1006";
export const isCashCode = (code: string) => code >= "1000" && code <= "1100" && code !== HELD_CODE;
export const isTreasuryCode = (code: string) => code >= "1000" && code <= "1100";
export const WALLET_CODE = "2000";

export type DayFigures = { date: string; fin: Financials; cash: bigint; held: bigint; wallet: bigint };
export type Window = { range: Range; total: Financials; days: DayFigures[]; closing: { cash: bigint; held: bigint; wallet: bigint; byAccount: Map<string, bigint> } };

/** All flow and balance figures for one currency over a range, one entry per day (zero-filled). */
export async function loadWindow(c: Conn, range: Range, currency: string): Promise<Window> {
  const { start } = validateRange(range);
  const [activity, delivered, opening] = await Promise.all([loadActivity(c, range, currency), loadDeliveredOrders(c, range, currency), loadBalances(c, start, currency)]);
  const bal = new Map<string, bigint>();
  for (const b of opening) if (isTreasuryCode(b.code) || b.code === WALLET_CODE) bal.set(b.code, b.type === "asset" ? b.debit - b.credit : b.credit - b.debit);
  const sumBal = (f: (code: string) => boolean) => [...bal].filter(([k]) => f(k)).reduce((s, [, v]) => s + v, 0n);
  const days: DayFigures[] = [];
  for (const date of daysOf(range)) {
    const rows = activity.filter((a) => a.day === date);
    for (const r of rows) {
      if (isTreasuryCode(r.code)) bal.set(r.code, (bal.get(r.code) ?? 0n) + r.debit - r.credit);
      else if (r.code === WALLET_CODE) bal.set(r.code, (bal.get(r.code) ?? 0n) + r.credit - r.debit);
    }
    const n = delivered.byDay.find((x) => x.day === date)?.n ?? 0;
    days.push({ date, fin: foldFinancials(rows, n), cash: sumBal(isCashCode), held: bal.get(HELD_CODE) ?? 0n, wallet: bal.get(WALLET_CODE) ?? 0n });
  }
  const total = foldFinancials(activity, delivered.totals.find((x) => x.currency === currency)?.n ?? 0);
  return { range, total, days, closing: { cash: sumBal(isCashCode), held: bal.get(HELD_CODE) ?? 0n, wallet: bal.get(WALLET_CODE) ?? 0n, byAccount: new Map([...bal].filter(([k]) => isTreasuryCode(k))) } };
}

// ---- subscriptions ----------------------------------------------------------------------------
export type SubBook = { subs: { id: string; status: string; createdAt: Date; cancelledAt: Date | null; pausedAt: Date | null; cycles: { date: string; currency: string; totalMinor: bigint }[] }[] };

/** Loads subscriptions with their ordered cycles (the order total of the latest ordered cycle is the recurring price). */
export async function loadSubBook(c: Conn): Promise<SubBook> {
  const subRows = await c.select().from(subscriptions);
  const cyc = await c
    .select({ subId: subscriptionCycles.subscriptionId, date: subscriptionCycles.cycleDate, currency: orders.currency, total: orders.totalMinor })
    .from(subscriptionCycles)
    .innerJoin(orders, eq(orders.id, subscriptionCycles.orderId))
    .where(eq(subscriptionCycles.status, "ordered"));
  return {
    subs: subRows.map((s) => ({
      id: s.id,
      status: s.status,
      createdAt: s.createdAt,
      cancelledAt: s.cancelledAt,
      pausedAt: s.pausedAt,
      cycles: cyc.filter((x) => x.subId === s.id).map((x) => ({ date: x.date, currency: x.currency, totalMinor: x.total })),
    })),
  };
}

const CADENCE_FACTOR: Record<string, [bigint, bigint]> = { weekly: [52n, 12n], biweekly: [26n, 12n], monthly: [1n, 1n] };

/**
 * Active subscriptions and MRR as of the end of `day` (UTC). A subscription is attributed to the currency of its latest ordered cycle
 * (none yet: not counted). MRR = recurring order total normalised to a month (weekly x 52/12), half-even per subscription.
 * History of pauses is approximate: only the current pause is known.
 */
export function subsAsOf(book: SubBook, cadences: Map<string, string>, day: string, currency: string): { active: number; mrr: bigint } {
  const end = new Date(dayStart(day).getTime() + DAY_MS);
  let active = 0;
  let mrr = 0n;
  for (const s of book.subs) {
    if (s.createdAt >= end || (s.cancelledAt && s.cancelledAt < end)) continue;
    if (s.status === "paused" && s.pausedAt && s.pausedAt < end) continue;
    const last = s.cycles.filter((x) => x.date <= day).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!last || last.currency !== currency) continue;
    active += 1;
    const [n, d] = CADENCE_FACTOR[cadences.get(s.id) ?? "monthly"] ?? [1n, 1n];
    mrr += divRoundHalfEven(last.totalMinor * n, d);
  }
  return { active, mrr };
}

export async function loadCadences(c: Conn): Promise<Map<string, string>> {
  const rows = await c.select({ id: subscriptions.id, cadence: subscriptions.cadence }).from(subscriptions);
  return new Map(rows.map((r) => [r.id, r.cadence]));
}

// ---- product margin, deferred ageing -------------------------------------------------------------
export type SkuMargin = { sku: string; productSlug: string; category: string; units: number; revenue: bigint; cogs: bigint };

/**
 * Product margin per SKU for deliveries recognised in the range: revenue = order-item line totals; COGS = 5xxx postings whose
 * source id is the delivery, shared across its items by line value. Delivery fees and discounts are not allocated to SKUs.
 */
export async function loadSkuMargins(c: Conn, r: Range, currency: string): Promise<SkuMargin[]> {
  const { start, end } = validateRange(r);
  const items = await c
    .select({
      deliveryId: orderItems.deliveryId,
      sku: productVariants.sku,
      slug: products.slug,
      catSlug: categories.slug,
      catName: categories.name,
      qty: orderItems.qty,
      line: orderItems.lineTotalMinor,
    })
    .from(orderItems)
    .innerJoin(productVariants, eq(productVariants.id, orderItems.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(
      and(
        eq(orderItems.currency, currency),
        sql`${orderItems.deliveryId}::text in (select ${journalEntries.sourceId} from ${journalEntries} where ${journalEntries.sourceType} = 'delivery' and ${journalEntries.postedAt} >= ${start.toISOString()} and ${journalEntries.postedAt} < ${end.toISOString()})`,
      ),
    );
  if (items.length === 0) return [];
  const ids = [...new Set(items.map((i) => i.deliveryId))];
  const cost = await c
    .select({ sourceId: journalEntries.sourceId, v: sql<string>`sum(${journalLines.debitMinor} - ${journalLines.creditMinor})::text` })
    .from(journalLines)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, journalLines.accountId))
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(inArray(journalEntries.sourceId, ids), inArray(ledgerAccounts.code, ["5000", "5010", "5020", "5030"]), eq(journalLines.currency, currency)))
    .groupBy(journalEntries.sourceId);
  const costOf = new Map(cost.map((x) => [x.sourceId, BigInt(x.v)]));
  const out = new Map<string, SkuMargin>();
  for (const id of ids) {
    const its = items.filter((i) => i.deliveryId === id);
    const weights = its.map((i) => i.line);
    const total = weights.reduce((s, w) => s + w, 0n);
    const shares = total > 0n && (costOf.get(id) ?? 0n) !== 0n ? allocate(money(costOf.get(id)!, currency), weights).map((m) => m.amountMinor) : its.map(() => 0n);
    its.forEach((i, ix) => {
      const name = (i.catName as Record<string, string> | null)?.en ?? i.catSlug ?? "uncategorised";
      const cur = out.get(i.sku) ?? { sku: i.sku, productSlug: i.slug, category: name, units: 0, revenue: 0n, cogs: 0n };
      cur.units += i.qty;
      cur.revenue += i.line;
      cur.cogs += shares[ix]!;
      out.set(i.sku, cur);
    });
  }
  return [...out.values()];
}

export const AGE_BUCKETS = ["0-2", "3-7", "8-14", "15+"] as const;
const bucketOf = (age: number) => (age <= 2 ? "0-2" : age <= 7 ? "3-7" : age <= 14 ? "8-14" : "15+");

/** Paid, not delivered: open deliveries of paid orders (item lines + delivery fee), aged from the order's payment time. */
export async function loadDeferredAgeing(c: Conn, currency: string, now: Date) {
  const rows = await c
    .select({
      paidAt: orders.paidAt,
      fee: deliveries.deliveryFeeMinor,
      items: sql<string>`coalesce((select sum(${orderItems.lineTotalMinor}) from ${orderItems} where ${orderItems.deliveryId} = ${deliveries.id}), 0)::text`,
    })
    .from(deliveries)
    .innerJoin(orders, eq(orders.id, deliveries.orderId))
    .where(and(eq(deliveries.currency, currency), ne(deliveries.state, "delivered"), ne(deliveries.state, "cancelled"), inArray(orders.state, ["paid", "in_progress", "partially_refunded"]), sql`${orders.paidAt} is not null`));
  const acc = new Map<string, { n: number; amount: bigint }>(AGE_BUCKETS.map((b) => [b, { n: 0, amount: 0n }]));
  for (const r of rows) {
    const b = acc.get(bucketOf(Math.max(0, Math.floor((now.getTime() - r.paidAt!.getTime()) / DAY_MS))))!;
    b.n += 1;
    b.amount += BigInt(r.items) + (r.fee ?? 0n);
  }
  return AGE_BUCKETS.map((bucket) => ({ bucket, deliveries: acc.get(bucket)!.n, amount: acc.get(bucket)!.amount }));
}

// ---- query_metric: whitelisted named metrics ------------------------------------------------------------
type Metric = (typeof REPORT_METRICS)[number];
export type MetricRow = { day: string; currency: string | null; value: number };
const safe = (v: bigint) => {
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) throw new ApiError(500, "amount_overflow", "Amount exceeds the safe integer range");
  return Number(v);
};

async function ledgerMetric(c: Conn, r: Range, pick: (f: Financials) => bigint): Promise<MetricRow[]> {
  const [activity, delivered] = await Promise.all([loadActivity(c, r), loadDeliveredOrders(c, r)]);
  const out: MetricRow[] = [];
  const keys = new Set(activity.map((a) => `${a.day}|${a.currency}`));
  for (const k of keys) {
    const [day, currency] = k.split("|") as [string, string];
    const f = foldFinancials(activity.filter((a) => a.day === day && a.currency === currency), delivered.byDay.find((x) => x.day === day && x.currency === currency)?.n ?? 0);
    out.push({ day, currency, value: safe(pick(f)) });
  }
  return out;
}

const dayOf = (col: unknown) => dayExpr(col);
const METRICS: Record<Metric, (c: Conn, r: Range) => Promise<MetricRow[]>> = {
  orders_placed: async (c, r) => {
    const { start, end } = validateRange(r);
    const d = dayOf(orders.placedAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.placedAt, start), lt(orders.placedAt, end))).groupBy(d)).map((x) => ({ ...x, currency: null }));
  },
  orders_cancelled: async (c, r) => {
    const { start, end } = validateRange(r);
    const d = dayOf(orders.updatedAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.state, "cancelled"), gte(orders.updatedAt, start), lt(orders.updatedAt, end))).groupBy(d)).map((x) => ({ ...x, currency: null }));
  },
  deliveries_delivered: async (c, r) => {
    const { start, end } = validateRange(r);
    const d = dayOf(orderEvents.createdAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(orderEvents).where(and(eq(orderEvents.toState, "delivered"), sql`${orderEvents.deliveryId} is not null`, gte(orderEvents.createdAt, start), lt(orderEvents.createdAt, end))).groupBy(d)).map((x) => ({ ...x, currency: null }));
  },
  care_issues_opened: async (c, r) => {
    const { start, end } = validateRange(r);
    const d = dayOf(careIssues.createdAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(careIssues).where(and(gte(careIssues.createdAt, start), lt(careIssues.createdAt, end))).groupBy(d)).map((x) => ({ ...x, currency: null }));
  },
  refunds_total_minor: async (c, r) => {
    const { start, end } = validateRange(r);
    const d = dayOf(refunds.createdAt);
    const rows = await c
      .select({ day: d, currency: refunds.currency, v: sql<string>`sum(${refunds.amountMinor})::text` })
      .from(refunds)
      .where(and(ne(refunds.state, "failed"), gte(refunds.createdAt, start), lt(refunds.createdAt, end)))
      .groupBy(d, refunds.currency);
    return rows.map((x) => ({ day: x.day, currency: x.currency, value: safe(BigInt(x.v)) }));
  },
  new_customers: async (c, r) => {
    const { start, end } = validateRange(r);
    const d = dayOf(users.createdAt);
    return (await c.select({ day: d, value: sql<number>`count(*)::int` }).from(users).where(and(gte(users.createdAt, start), lt(users.createdAt, end))).groupBy(d)).map((x) => ({ ...x, currency: null }));
  },
  net_revenue_minor: (c, r) => ledgerMetric(c, r, (f) => f.netRevenue),
  gross_margin_minor: (c, r) => ledgerMetric(c, r, (f) => f.grossMargin),
  contribution_minor: (c, r) => ledgerMetric(c, r, (f) => f.contribution),
  orders_delivered: async (c, r) => {
    const { byDay } = await loadDeliveredOrders(c, r);
    const m = new Map<string, number>();
    for (const x of byDay) m.set(x.day, (m.get(x.day) ?? 0) + x.n);
    return [...m].map(([day, value]) => ({ day, currency: null, value }));
  },
};

/** Daily series for a named metric over the range. */
export const metricSeries = (c: Conn, metric: Metric, r: Range) => METRICS[metric](c, r);
