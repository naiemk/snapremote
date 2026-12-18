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
