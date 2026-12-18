import { z } from "zod";
import { currencySchema, orderStateSchema } from "./commerce.js";
import { cfoCurrencySchema } from "./cfo.js";
import { defineRoute } from "./index.js";

const minor = z.number().int();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int();

export const dailyOpsDaySchema = z.object({
  date: day,
  ordersByState: z.array(z.object({ state: orderStateSchema, count })),
  deliveriesDue: count,
  deliveriesDelivered: count,
  /** Due that day, not delivered or cancelled, and the day is over (or it was delivered after its date). */
  deliveriesLate: count,
  refunds: z.array(z.object({ currency: currencySchema, count, amountMinor: minor })),
});
export const dailyOpsReportSchema = z.object({
  generatedAt: z.string().datetime(),
  today: dailyOpsDaySchema,
  yesterday: dailyOpsDaySchema,
  openCareIssues: count,
  openAlerts: z.object({ info: count, warn: count, critical: count }),
});
export const dailyOpsReportRoute = defineRoute({
  name: "get_daily_ops_report",
  method: "GET",
  path: "/v1/reports/daily-ops",
  input: z.object({}),
  output: dailyOpsReportSchema,
  scope: "reports:read",
});

export const pnlReportRoute = defineRoute({
  name: "get_pnl_report",
  method: "GET",
  path: "/v1/reports/pnl",
  input: z.object({ from: day, to: day }),
  output: z.object({
    from: day,
    to: day,
    currencies: z.array(
      z.object({
        currency: currencySchema,
        revenueMinor: minor,
        refundsMinor: minor,
        netRevenueMinor: minor,
        paymentFeesMinor: minor,
        openingDeferredRevenueMinor: minor,
        closingDeferredRevenueMinor: minor,
      }),
    ),
    detail: z.array(cfoCurrencySchema),
  }),
  scope: "finance:read",
});

export const REPORT_METRICS = ["orders_placed", "orders_cancelled", "deliveries_delivered", "care_issues_opened", "refunds_total_minor", "new_customers", "net_revenue_minor", "gross_margin_minor", "contribution_minor", "orders_delivered"] as const;
export const reportMetricSchema = z.enum(REPORT_METRICS);
/** Named metrics only (fixed whitelist, no raw SQL). Daily series over the range, oldest first. */
export const queryMetricRoute = defineRoute({
  name: "query_metric",
  method: "GET",
  path: "/v1/reports/metrics/:metric",
  input: z.object({ metric: reportMetricSchema, from: day, to: day }),
  output: z.object({
    metric: reportMetricSchema,
    from: day,
    to: day,
    /** Per day (UTC); amount metrics are per currency, so one point per day and currency. Days with no activity are omitted. */
    points: z.array(z.object({ date: day, currency: currencySchema.nullable(), value: z.number().int() })),
    total: z.array(z.object({ currency: currencySchema.nullable(), value: z.number().int() })),
  }),
  scope: "reports:read",
});
