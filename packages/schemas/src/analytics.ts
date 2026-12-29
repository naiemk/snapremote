import { z } from "zod";
import { countryCodeSchema } from "./commerce.js";
import { defineRoute } from "./route.js";

// ---- ingestion (public, cookieless) --------------------------------------------------------------------------------
const propValue = z.union([z.string().max(100), z.number().finite(), z.boolean()]);

export const analyticsElementSchema = z.object({
  /** The element\'s data-track label only (the tracker sends none otherwise), at most 80 chars. Never an input value. The server scrubs emails, phones and long digit runs. */
  label: z.string().max(80).optional(),
  tag: z.string().max(16).optional(),
  /** The element's data-track attribute. */
  track: z.string().max(64).optional(),
  /** Link target path (no query string). */
  href: z.string().max(300).optional(),
});

/** Written only by the server (source = 'server'); the public endpoint refuses them so the funnel cannot be forged. */
export const RESERVED_EVENT_NAMES = ["order_placed", "paid"] as const;

export const analyticsEventInSchema = z.object({
  type: z.enum(["pageview", "click", "event"]),
  /** Event name for type "event", e.g. add_to_cart. */
  name: z.string().min(1).max(64).regex(/^[a-z0-9_.:-]+$/i).optional(),
  /** Page path. A query string is dropped (utm_* go into props). */
  path: z.string().min(1).max(300),
  country: countryCodeSchema.optional(),
  locale: z.enum(["en", "sv", "fa", "tr"]).optional(),
  /** document.referrer; only the host is stored. */
  referrer: z.string().max(300).optional(),
  element: analyticsElementSchema.optional(),
  xPct: z.number().min(0).max(100).optional(),
  yPct: z.number().min(0).max(100).optional(),
  docH: z.number().int().min(0).max(1_000_000).optional(),
  vw: z.number().int().min(0).max(20_000).optional(),
  props: z.record(z.string().max(32), propValue).refine((p) => Object.keys(p).length <= 12, "at most 12 props").optional(),
}).superRefine((e, ctx) => {
  if (e.name && (RESERVED_EVENT_NAMES as readonly string[]).includes(e.name.toLowerCase())) ctx.addIssue({ code: "custom", path: ["name"], message: "reserved event name" });
  if (e.path.trim().toLowerCase().startsWith("/server")) ctx.addIssue({ code: "custom", path: ["path"], message: "reserved path" });
});
export type AnalyticsEventIn = z.infer<typeof analyticsEventInSchema>;

export const ANALYTICS_BATCH_MAX = 50;
export const ANALYTICS_BODY_MAX_BYTES = 32 * 1024;

/** Public ingestion for the shop tracker. Not an MCP tool. Same-visitor events are grouped into sessions by the server. */
export const trackEventsRoute = defineRoute({
  name: "track_events",
  method: "POST",
  path: "/v1/analytics/events",
  input: z.object({ events: z.array(analyticsEventInSchema).min(1).max(ANALYTICS_BATCH_MAX) }),
  output: z.object({ accepted: z.number().int(), dropped: z.number().int() }),
  scope: "public",
});

// ---- reads (analytics:read) ----------------------------------------------------------------------------------------
const iso = z.string().datetime();
/** Preset window ("7d", "30d", "today") or an explicit from/to. Defaults to the last 7 days. */
const rangeFields = {
  range: z.enum(["today", "7d", "30d", "90d", "180d"]).default("7d"),
  from: iso.optional(),
  to: iso.optional(),
};
const filterFields = {
  country: countryCodeSchema.optional(),
  locale: z.enum(["en", "sv", "fa", "tr"]).optional(),
};
const countRow = <K extends string>(k: K) => z.object({ [k]: z.string(), count: z.number().int() } as Record<K, z.ZodString> & { count: z.ZodNumber });

export const analyticsOverviewRoute = defineRoute({
  name: "analytics_overview",
  method: "GET",
  path: "/v1/admin/analytics/overview",
  input: z.object({ ...rangeFields, ...filterFields }),
  output: z.object({
    from: iso,
    to: iso,
    /** Distinct visitor hashes. The hash rotates daily, so a multi-day figure counts unique visitor-days. */
    visitors: z.number().int(),
    sessions: z.number().int(),
    pageviews: z.number().int(),
    byDay: z.array(z.object({ day: z.string(), visitors: z.number().int(), sessions: z.number().int(), pageviews: z.number().int() })),
    byCountry: z.array(countRow("country")),
    byLocale: z.array(countRow("locale")),
    byDevice: z.array(countRow("device")),
    topReferrers: z.array(countRow("host")),
  }),
  scope: "analytics:read",
});

export const FUNNEL_STEPS = ["pageview", "product_view", "add_to_cart", "begin_checkout", "order_placed", "paid"] as const;
export const analyticsFunnelRoute = defineRoute({
  name: "analytics_funnel",
  method: "GET",
  path: "/v1/admin/analytics/funnel",
  input: z.object({ ...rangeFields, ...filterFields }),
  output: z.object({
    from: iso,
    to: iso,
    steps: z.array(
      z.object({
        step: z.enum(FUNNEL_STEPS),
        sessions: z.number().int(),
        /** Share of the first step. */
        pctOfFirst: z.number(),
        /** Share of the previous step. */
        pctOfPrevious: z.number(),
      }),
    ),
  }),
  scope: "analytics:read",
});

export const analyticsTopPagesRoute = defineRoute({
  name: "analytics_top_pages",
  method: "GET",
  path: "/v1/admin/analytics/top-pages",
  input: z.object({ ...rangeFields, ...filterFields, limit: z.coerce.number().int().min(1).max(100).default(20) }),
  output: z.object({ pages: z.array(z.object({ path: z.string(), views: z.number().int(), visitors: z.number().int() })) }),
  scope: "analytics:read",
});

export const analyticsTopProductsRoute = defineRoute({
  name: "analytics_top_products",
  method: "GET",
  path: "/v1/admin/analytics/top-products",
  input: z.object({ ...rangeFields, ...filterFields, limit: z.coerce.number().int().min(1).max(100).default(20) }),
  output: z.object({
    products: z.array(z.object({ product: z.string(), views: z.number().int(), addToCart: z.number().int(), purchases: z.number().int() })),
  }),
  scope: "analytics:read",
});

export const analyticsClicksRoute = defineRoute({
  name: "analytics_clicks",
  method: "GET",
  path: "/v1/admin/analytics/clicks",
  input: z.object({
    path: z.string().min(1).max(300),
    ...rangeFields,
    device: z.enum(["mobile", "tablet", "desktop"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  }),
  output: z.object({
    path: z.string(),
    totalClicks: z.number().int(),
    elements: z.array(z.object({ label: z.string().nullable(), track: z.string().nullable(), tag: z.string().nullable(), clicks: z.number().int() })),
    /** Up to 5000 recent click positions as a share of the document width/height, for a click map. */
    points: z.array(z.object({ xPct: z.number(), yPct: z.number() })),
    medianDocH: z.number().nullable(),
    medianVw: z.number().nullable(),
  }),
  scope: "analytics:read",
});
