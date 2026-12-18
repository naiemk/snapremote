import { z } from "zod";
import { currencySchema, paymentRailSchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const minor = z.number().int();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Longest range one call may cover (days, inclusive). */
export const CFO_MAX_DAYS = 366;

export const cfoFiguresSchema = z.object({
  /** Recognised revenue: credits to 4000 product + 4010 delivery on delivery. Already net of discounts and refunds made before delivery. */
  grossSalesMinor: minor,
  /** Refunds paid after delivery (debits to 4200, contra revenue). */
  refundsMinor: minor,
  /** Refunds paid before delivery (released from deferred revenue 2010), excluding orphan-capture refunds. Already deducted from recognised revenue; shown for information only, not a revenue movement. */
  refundsBeforeDeliveryMinor: minor,
  /** Recognised revenue - refunds after delivery. */
  netRevenueMinor: minor,
  /** Distinct orders with a delivery recognised in the period (an order delivered across two days counts on each day; totals count it once). */
  orders: z.number().int(),
  /** Net revenue / delivered orders, half-even, 0 when there are no orders. */
  aovMinor: minor,
  /** Payments captured (payments table). */
  cashInMinor: minor,
  cashInByRail: z.array(z.object({ rail: paymentRailSchema, amountMinor: minor, payments: z.number().int() })),
  /** Processor fees recorded (debits to 6010); 0 when the rail records none. */
  paymentFeesMinor: minor,
});

export const cfoDaySchema = cfoFiguresSchema.extend({
  date: day,
  /** Deferred revenue (2010) balance at the end of this day: paid, not yet delivered. */
  deferredRevenueMinor: minor,
});

export const cfoCurrencySchema = z.object({
  currency: currencySchema,
  totals: cfoFiguresSchema,
  openingDeferredRevenueMinor: minor,
  closingDeferredRevenueMinor: minor,
  /** Days with activity only, oldest first. */
  days: z.array(cfoDaySchema),
});

export const cfoDailyReportRoute = defineRoute({
  name: "get_cfo_daily_report",
  method: "GET",
  path: "/v1/ledger/cfo-daily",
  input: z.object({ from: day, to: day }),
  output: z.object({
    from: day,
    to: day,
    currencies: z.array(cfoCurrencySchema),
    /** Refunds submitted and not yet settled, as of now (not limited to the range). */
    refundsPending: z.array(z.object({ currency: currencySchema, count: z.number().int(), amountMinor: minor })),
  }),
  scope: "ledger:read",
});

// ---- CFO dashboard (docs/07-finance.md section 4) and report export (section 5) ----------------------

export const CFO_PERIODS = ["today", "wtd", "mtd", "qtd", "ytd", "custom"] as const;
export const CFO_COMPARES = ["previous", "last_year", "none"] as const;
export const CFO_TILE_KEYS = [
  "net_revenue",
  "gross_margin_pct",
  "contribution_per_order",
  "orders_delivered",
  "aov",
  "active_subscriptions",
  "mrr",
  "cash",
  "held_at_processor",
  "wallet_liability",
  "open_disputes",
  "fx_realised",
] as const;

const bps = z.number().int();
export const cfoTileSchema = z.object({
  key: z.enum(CFO_TILE_KEYS),
  /** money = minor units of the view currency; count = a whole number; percent_bps = basis points (1% = 100). */
  kind: z.enum(["money", "count", "percent_bps"]),
  value: minor,
  /** Same metric over the compare window; null when compare is none. Balances are compared at the compare window end. */
  compare: minor.nullable(),
  /** value - compare (for percent_bps: percentage-point change in bps). */
  delta: minor.nullable(),
  /** delta relative to |compare| in bps; null when compare is 0 or absent, and for percent_bps tiles. */
  deltaBps: bps.nullable(),
  /** One point per day of the window (flows per day; balances at day end). */
  sparkline: z.array(z.object({ date: day, value: minor })),
});

const skuRow = z.object({
  sku: z.string(),
  productSlug: z.string(),
  units: z.number().int(),
  revenueMinor: minor,
  cogsMinor: minor,
  grossProfitMinor: minor,
  gmBps: bps,
});

export const cfoDashboardRoute = defineRoute({
  name: "get_cfo_dashboard",
  method: "GET",
  path: "/v1/finance/dashboard",
  input: z.object({
    period: z.enum(CFO_PERIODS).default("mtd"),
    /** Required for period=custom. */
    from: day.optional(),
    to: day.optional(),
    compare: z.enum(CFO_COMPARES).default("previous"),
    currency: currencySchema.default("USD"),
  }),
  output: z.object({
    period: z.enum(CFO_PERIODS),
    currency: currencySchema,
    from: day,
    to: day,
    compare: z.object({ mode: z.enum(CFO_COMPARES), from: day, to: day }).nullable(),
    /** Row 1. */
    tiles: z.array(cfoTileSchema),
    /** Disputes are not tracked yet (no disputes table): the tile is always 0 until the disputes work lands. */
    disputesTracked: z.boolean(),
    /** Row 2. Weeks start on Monday (UTC); partial weeks at the window edges are included as is. */
    weekly: z.array(z.object({ weekStart: day, revenueMinor: minor, cogsMinor: minor, grossMarginMinor: minor, gmBps: bps })),
    /** Per average delivered order; each step is rounded half-even on its own. Costs are negative. */
    waterfall: z.object({
      orders: z.number().int(),
      steps: z.array(
        z.object({
          key: z.enum(["price", "discounts", "refunds", "vendor_cost", "vendor_delivery_fee", "failed_placements", "fulfiller_fee", "payment_fees", "chargebacks", "notifications"]),
          amountMinor: minor,
        }),
      ),
      contributionMinor: minor,
    }),
    cashByAccount: z.array(z.object({ code: z.string(), name: z.string(), balanceMinor: minor, heldAtProcessor: z.boolean() })),
    /** Row 3. Product revenue = delivered order-item line totals; COGS = cost postings sourced from the delivery, shared by line value. */
    marginByCategory: z.array(z.object({ category: z.string(), revenueMinor: minor, cogsMinor: minor, grossProfitMinor: minor, gmBps: bps })),
    topSkus: z.array(skuRow),
    bottomSkus: z.array(skuRow),
    /** Paid but not delivered, aged from payment to now (UTC). */
    deferredAgeing: z.array(z.object({ bucket: z.enum(["0-2", "3-7", "8-14", "15+"]), deliveries: z.number().int(), amountMinor: minor })),
  }),
  scope: "finance:read",
});

export const EXPORT_REPORTS = ["trial_balance", "pnl_by_month", "sales_register", "wallet_liability", "balance_sheet"] as const;
export const exportReportSchema = z.enum(EXPORT_REPORTS);

export const exportReportRoute = defineRoute({
  name: "export_report",
  method: "GET",
  path: "/v1/reports/export/:report",
  input: z.object({
    report: exportReportSchema,
    /** pnl_by_month and sales_register: inclusive range (default: year to date). */
    from: day.optional(),
    to: day.optional(),
    /** trial_balance, balance_sheet: as of the end of this day (default: now). */
    asOf: day.optional(),
    /** Restrict to one currency; default all currencies, one block per currency. */
    currency: currencySchema.optional(),
  }),
  output: z.object({ report: exportReportSchema, filename: z.string(), contentType: z.literal("text/csv"), csv: z.string() }),
  scope: "finance:read",
});
