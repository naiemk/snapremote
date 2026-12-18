import type { CFO_TILE_KEYS } from "@snapremote/schemas";
import { divRoundHalfEven } from "@snapremote/money";
import { disputes } from "@snapremote/db";
import { eq } from "drizzle-orm";
import type { Conn } from "../payments/service.js";
import { num } from "../routes/payments.js";
import {
  AGE_BUCKETS,
  HELD_CODE,
  type CompareMode,
  type Financials,
  type Period,
  type Range,
  type Window,
  aov,
  compareRange,
  contributionPerOrder,
  daysOf,
  dayStart,
  gmBps,
  isTreasuryCode,
  isoDay,
  loadBalances,
  loadCadences,
  loadDeferredAgeing,
  loadSkuMargins,
  loadSubBook,
  loadWindow,
  perOrder,
  resolvePeriod,
  subsAsOf,
  validateRange,
} from "./index.js";

type Tile = { key: (typeof CFO_TILE_KEYS)[number]; kind: "money" | "count" | "percent_bps"; value: bigint; compare: bigint | null; sparkline: { date: string; value: bigint }[] };

const deltaBps = (value: bigint, compare: bigint | null) => (compare === null || compare === 0n ? null : divRoundHalfEven((value - compare) * 10_000n, compare < 0n ? -compare : compare));

function weekStart(day: string) {
  const d = dayStart(day);
  return isoDay(new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000));
}

export async function buildDashboard(c: Conn, input: { period: Period; from?: string; to?: string; compare: CompareMode; currency: string }, now = new Date()) {
  const range = resolvePeriod(input.period, input, now);
  validateRange(range);
  const cmp = compareRange(range, input.compare);
  if (cmp) validateRange(cmp);
  const cur = input.currency;
  const [win, cwin, book, cadences] = await Promise.all([loadWindow(c, range, cur), cmp ? loadWindow(c, cmp, cur) : Promise.resolve(null), loadSubBook(c), loadCadences(c)]);

  // Subscription sparklines sample at most 60 dates; the end value is always exact.
  const sampled = (r: Range) => {
    const ds = daysOf(r);
    const step = Math.max(1, Math.ceil(ds.length / 60));
    return ds.filter((_, i) => i % step === 0 || i === ds.length - 1);
  };
  const flow = (w: Window, f: (x: Financials) => bigint) => w.days.map((d) => ({ date: d.date, value: f(d.fin) }));
  const bal = (w: Window, f: (d: Window["days"][number]) => bigint) => w.days.map((d) => ({ date: d.date, value: f(d) }));
  const subsSeries = (r: Range, pick: (x: { active: number; mrr: bigint }) => bigint) => sampled(r).map((date) => ({ date, value: pick(subsAsOf(book, cadences, date, cur)) }));

  const disputeRows = await c.select({ openedAt: disputes.openedAt, resolvedAt: disputes.resolvedAt }).from(disputes).where(eq(disputes.currency, cur));
  const openAt = (day: string): bigint => {
    const end = dayStart(day).getTime() + 86_400_000;
    return BigInt(disputeRows.filter((r) => r.openedAt.getTime() < end && (!r.resolvedAt || r.resolvedAt.getTime() >= end)).length);
  };

  const mk = (key: Tile["key"], kind: Tile["kind"], value: bigint, compare: bigint | null, sparkline: Tile["sparkline"]): Tile => ({ key, kind, value, compare, sparkline });
  const subsNow = subsAsOf(book, cadences, range.to, cur);
  const subsCmp = cmp ? subsAsOf(book, cadences, cmp.to, cur) : null;
  const t = win.total;
  const ct = cwin?.total ?? null;
  const tiles: Tile[] = [
    mk("net_revenue", "money", t.netRevenue, ct && ct.netRevenue, flow(win, (f) => f.netRevenue)),
    mk("gross_margin_pct", "percent_bps", gmBps(t.grossMargin, t.netRevenue), ct && gmBps(ct.grossMargin, ct.netRevenue), flow(win, (f) => gmBps(f.grossMargin, f.netRevenue))),
    mk("contribution_per_order", "money", contributionPerOrder(t), ct && contributionPerOrder(ct), flow(win, contributionPerOrder)),
    mk("orders_delivered", "count", BigInt(t.orders), ct && BigInt(ct.orders), flow(win, (f) => BigInt(f.orders))),
    mk("aov", "money", aov(t), ct && aov(ct), flow(win, aov)),
    mk("active_subscriptions", "count", BigInt(subsNow.active), subsCmp && BigInt(subsCmp.active), subsSeries(range, (x) => BigInt(x.active))),
    mk("mrr", "money", subsNow.mrr, subsCmp && subsCmp.mrr, subsSeries(range, (x) => x.mrr)),
    mk("cash", "money", win.closing.cash, cwin && cwin.closing.cash, bal(win, (d) => d.cash)),
    mk("held_at_processor", "money", win.closing.held, cwin && cwin.closing.held, bal(win, (d) => d.held)),
    mk("wallet_liability", "money", win.closing.wallet, cwin && cwin.closing.wallet, bal(win, (d) => d.wallet)),
    // Disputes open (not yet won, lost or accepted) at the end of each day.
    mk("open_disputes", "count", openAt(range.to), cmp ? openAt(cmp.to) : null, win.days.map((d) => ({ date: d.date, value: openAt(d.date) }))),
    mk("fx_realised", "money", t.fxRealised, ct && ct.fxRealised, flow(win, (f) => f.fxRealised)),
  ];

  const weeks = new Map<string, { rev: bigint; cogs: bigint }>();
  for (const d of win.days) {
    const w = weeks.get(weekStart(d.date)) ?? { rev: 0n, cogs: 0n };
    w.rev += d.fin.netRevenue;
    w.cogs += d.fin.cogs;
    weeks.set(weekStart(d.date), w);
  }

  const per = (v: bigint) => num(perOrder(v, t.orders));
  const steps = [
    ["price", t.productRevenue + t.deliveryRevenue + t.serviceRevenue],
    ["discounts", -t.discounts],
    ["refunds", -t.refunds],
    ["vendor_cost", -t.vendorCost],
    ["vendor_delivery_fee", -t.vendorDeliveryFee],
    ["failed_placements", -t.failedPlacements],
    ["fulfiller_fee", -t.fulfillerFees],
    ["payment_fees", -t.paymentFees],
    ["chargebacks", -t.chargebacks],
    ["notifications", -t.notifications],
  ] as const;

  const accts = (await loadBalances(c, new Date(dayStart(range.to).getTime() + 86_400_000), cur)).filter((b) => isTreasuryCode(b.code));
  const skus = (await loadSkuMargins(c, range, cur)).map((s) => ({ ...s, gp: s.revenue - s.cogs }));
  const cats = new Map<string, { revenue: bigint; cogs: bigint }>();
  for (const s of skus) {
    const x = cats.get(s.category) ?? { revenue: 0n, cogs: 0n };
    x.revenue += s.revenue;
    x.cogs += s.cogs;
    cats.set(s.category, x);
  }
  const skuRow = (s: (typeof skus)[number]) => ({ sku: s.sku, productSlug: s.productSlug, units: s.units, revenueMinor: num(s.revenue), cogsMinor: num(s.cogs), grossProfitMinor: num(s.gp), gmBps: num(gmBps(s.gp, s.revenue)) });
  const byGp = [...skus].sort((a, b) => (a.gp === b.gp ? a.sku.localeCompare(b.sku) : a.gp > b.gp ? -1 : 1));
  const ageing = await loadDeferredAgeing(c, cur, now);

  return {
    period: input.period,
    currency: cur,
    from: range.from,
    to: range.to,
    compare: cmp ? { mode: input.compare, from: cmp.from, to: cmp.to } : null,
    tiles: tiles.map((x) => ({
      key: x.key,
      kind: x.kind,
      value: num(x.value),
      compare: x.compare === null ? null : num(x.compare),
      delta: x.compare === null ? null : num(x.value - x.compare),
      deltaBps: x.kind === "percent_bps" ? null : (() => { const v = deltaBps(x.value, x.compare); return v === null ? null : num(v); })(),
      sparkline: x.sparkline.map((p) => ({ date: p.date, value: num(p.value) })),
    })),
    disputesTracked: true,
    weekly: [...weeks].sort(([a], [b]) => a.localeCompare(b)).map(([weekStartDay, w]) => ({ weekStart: weekStartDay, revenueMinor: num(w.rev), cogsMinor: num(w.cogs), grossMarginMinor: num(w.rev - w.cogs), gmBps: num(gmBps(w.rev - w.cogs, w.rev)) })),
    waterfall: { orders: t.orders, steps: steps.map(([key, v]) => ({ key, amountMinor: per(v) })), contributionMinor: num(contributionPerOrder(t)) },
    cashByAccount: accts.map((a) => ({ code: a.code, name: a.name, balanceMinor: num(a.debit - a.credit), heldAtProcessor: a.code === HELD_CODE })),
    marginByCategory: [...cats].map(([category, x]) => ({ category, revenueMinor: num(x.revenue), cogsMinor: num(x.cogs), grossProfitMinor: num(x.revenue - x.cogs), gmBps: num(gmBps(x.revenue - x.cogs, x.revenue)) })).sort((a, b) => b.grossProfitMinor - a.grossProfitMinor || a.category.localeCompare(b.category)),
    topSkus: byGp.slice(0, 20).map(skuRow),
    bottomSkus: byGp.slice(-20).reverse().map(skuRow),
    deferredAgeing: AGE_BUCKETS.map((bucket) => ({ bucket, deliveries: ageing.find((a) => a.bucket === bucket)!.deliveries, amountMinor: num(ageing.find((a) => a.bucket === bucket)!.amount) })),
  };
}

