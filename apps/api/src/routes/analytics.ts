import {
  ANALYTICS_BODY_MAX_BYTES,
  FUNNEL_STEPS,
  analyticsClicksRoute,
  analyticsFunnelRoute,
  analyticsOverviewRoute,
  analyticsTopPagesRoute,
  analyticsTopProductsRoute,
  trackEventsRoute,
} from "@snapremote/schemas";
import type { Db } from "@snapremote/db";
import { sql, type SQL } from "drizzle-orm";
import { ingestEvents } from "../analytics/service.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";

type RangeIn = { range: "today" | "7d" | "30d" | "90d" | "180d"; from?: string; to?: string };
const DAY = 86_400_000;

/** Explicit from/to win; otherwise a preset ending now. "today" starts at UTC midnight. */
export function resolveRange(i: RangeIn, now = new Date()): { from: Date; to: Date } {
  if (i.from || i.to) {
    const to = i.to ? new Date(i.to) : now;
    const from = i.from ? new Date(i.from) : new Date(to.getTime() - 7 * DAY);
    if (from >= to) throw new ApiError(400, "invalid_range", "from must be before to");
    return { from, to };
  }
  if (i.range === "today") return { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())), to: now };
  const days = { "7d": 7, "30d": 30, "90d": 90, "180d": 180 }[i.range];
  return { from: new Date(now.getTime() - days * DAY), to: now };
}

/** Base WHERE for events in range. The country/locale filter applies to the event, except in the funnel (see there). */
function where(r: { from: Date; to: Date }, f: { country?: string; locale?: string }, extra: SQL[] = []): SQL {
  const parts = [sql`created_at >= ${r.from.toISOString()}::timestamptz`, sql`created_at < ${r.to.toISOString()}::timestamptz`];
  if (f.country) parts.push(sql`country = ${f.country}`);
  if (f.locale) parts.push(sql`locale = ${f.locale}`);
  return sql.join([...parts, ...extra], sql` and `);
}

const n = (v: unknown) => Number(v ?? 0);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

export const analyticsRouteImpls: RouteImpl[] = [
  implement(trackEventsRoute, {
    tags: ["analytics"],
    mcp: false,
    readOnly: true,
    bodyLimit: ANALYTICS_BODY_MAX_BYTES,
    handler: async ({ db, input, client }) => {
      if (!client) throw new ApiError(400, "bad_request", "HTTP only");
      return ingestEvents(db as unknown as Db, client, input.events);
    },
  }),

  implement(analyticsOverviewRoute, {
    tags: ["analytics"],
    handler: async ({ db, input }) => {
      const r = resolveRange(input);
      const w = where(r, input);
      const wp = where(r, input, [sql`type = 'pageview'`]);
      const [tot] = (await db.execute(sql`select count(distinct visitor_hash)::int v, count(distinct session_id)::int s, count(*) filter (where type='pageview')::int p from analytics_events where source = 'client' and ${w}`)).rows;
      const days = (await db.execute(sql`select to_char(created_at at time zone 'UTC','YYYY-MM-DD') d, count(distinct visitor_hash)::int v, count(distinct session_id)::int s, count(*) filter (where type='pageview')::int p from analytics_events where source = 'client' and ${w} group by 1 order by 1`)).rows;
      const grp = async (col: string, filter: SQL) =>
        (await db.execute(sql`select ${sql.raw(col)} k, count(*)::int c from analytics_events where ${filter} and ${sql.raw(col)} is not null group by 1 order by 2 desc, 1 limit 20`)).rows.map((x) => ({ k: String(x.k), count: n(x.c) }));
      const [c, l, d, ref] = await Promise.all([grp("country", wp), grp("locale", wp), grp("device", wp), grp("referrer_host", wp)]);
      return {
        from: r.from.toISOString(),
        to: r.to.toISOString(),
        visitors: n(tot?.v),
        sessions: n(tot?.s),
        pageviews: n(tot?.p),
        byDay: days.map((x) => ({ day: String(x.d), visitors: n(x.v), sessions: n(x.s), pageviews: n(x.p) })),
        byCountry: c.map((x) => ({ country: x.k, count: x.count })),
        byLocale: l.map((x) => ({ locale: x.k, count: x.count })),
        byDevice: d.map((x) => ({ device: x.k, count: x.count })),
        topReferrers: ref.map((x) => ({ host: x.k, count: x.count })),
      };
    },
  }),

  implement(analyticsFunnelRoute, {
    tags: ["analytics"],
    handler: async ({ db, input }) => {
      const r = resolveRange(input);
      // Per session and step: the earliest time it happened. A step counts only when it happened at or after the previous
      // step, so the funnel is ordered. Country/locale filter = the session has any event with that value (server events
      // such as order_placed and paid carry no country of their own unless copied from the session).
      const filters: SQL[] = [];
      if (input.country) filters.push(sql`session_id in (select session_id from ev where country = ${input.country})`);
      if (input.locale) filters.push(sql`session_id in (select session_id from ev where locale = ${input.locale})`);
            const q = sql`
        with ev as (select session_id, created_at, type, name, country, locale, source from analytics_events where created_at >= ${r.from.toISOString()}::timestamptz and created_at < ${r.to.toISOString()}::timestamptz),
        s0 as (select session_id, min(created_at) t from ev where type = 'pageview' group by 1),
        s1 as (select e.session_id, min(e.created_at) t from ev e join s0 using (session_id) where e.name = 'product_view' and e.created_at >= s0.t group by 1),
        s2 as (select e.session_id, min(e.created_at) t from ev e join s1 using (session_id) where e.name = 'add_to_cart' and e.created_at >= s1.t group by 1),
        s3 as (select e.session_id, min(e.created_at) t from ev e join s2 using (session_id) where e.name = 'begin_checkout' and e.created_at >= s2.t group by 1),
        s4 as (select e.session_id, min(e.created_at) t from ev e join s3 using (session_id) where e.name = 'order_placed' and e.source = 'server' and e.created_at >= s3.t group by 1),
        s5 as (select e.session_id, min(e.created_at) t from ev e join s4 using (session_id) where e.name = 'paid' and e.source = 'server' and e.created_at >= s4.t group by 1)
        select
          (select count(*) from s0 ${filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``})::int c0,
          (select count(*) from s1 ${filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``})::int c1,
          (select count(*) from s2 ${filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``})::int c2,
          (select count(*) from s3 ${filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``})::int c3,
          (select count(*) from s4 ${filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``})::int c4,
          (select count(*) from s5 ${filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``})::int c5`;
      const [row] = (await db.execute(q)).rows;
      const counts = [0, 1, 2, 3, 4, 5].map((i) => n(row?.[`c${i}`]));
      return {
        from: r.from.toISOString(),
        to: r.to.toISOString(),
        steps: FUNNEL_STEPS.map((step, i) => ({ step, sessions: counts[i]!, pctOfFirst: pct(counts[i]!, counts[0]!), pctOfPrevious: i === 0 ? 100 : pct(counts[i]!, counts[i - 1]!) })),
      };
    },
  }),

  implement(analyticsTopPagesRoute, {
    tags: ["analytics"],
    handler: async ({ db, input }) => {
      const r = resolveRange(input);
      const rows = (await db.execute(sql`select path, count(*)::int v, count(distinct visitor_hash)::int u from analytics_events where ${where(r, input, [sql`type = 'pageview'`])} group by path order by v desc, path limit ${input.limit}`)).rows;
      return { pages: rows.map((x) => ({ path: String(x.path), views: n(x.v), visitors: n(x.u) })) };
    },
  }),

  implement(analyticsTopProductsRoute, {
    tags: ["analytics"],
    handler: async ({ db, input }) => {
      const r = resolveRange(input);
      // Key = product slug (the tracker sends slug and productId). Purchases = paid orders' items, by product slug, for
      // orders whose paid event falls in the range.
      const rows = (
        await db.execute(sql`
          with ev as (
            select coalesce(props->>'slug', props->>'productId') p, name, count(*)::int c
            from analytics_events where ${where(r, input, [sql`name in ('product_view','add_to_cart')`])} and coalesce(props->>'slug', props->>'productId') is not null
            group by 1, 2
          ),
          paid as (
            select pr.slug p, sum(oi.qty)::int c
            from analytics_events a
            join order_items oi on oi.order_id = (case when a.props->>'orderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (a.props->>'orderId')::uuid end)
            join product_variants v on v.id = oi.variant_id
            join products pr on pr.id = v.product_id
            where a.name = 'paid' and a.source = 'server' and a.created_at >= ${r.from.toISOString()}::timestamptz and a.created_at < ${r.to.toISOString()}::timestamptz${input.country ? sql` and a.country = ${input.country}` : sql``}${input.locale ? sql` and a.locale = ${input.locale}` : sql``}
            group by 1
          ),
          keys as (select p from ev union select p from paid)
          select k.p product,
            coalesce((select c from ev where ev.p = k.p and name = 'product_view'), 0) views,
            coalesce((select c from ev where ev.p = k.p and name = 'add_to_cart'), 0) atc,
            coalesce((select c from paid where paid.p = k.p), 0) purchases
          from keys k order by views desc, atc desc, product limit ${input.limit}`)
      ).rows;
      return { products: rows.map((x) => ({ product: String(x.product), views: n(x.views), addToCart: n(x.atc), purchases: n(x.purchases) })) };
    },
  }),

  implement(analyticsClicksRoute, {
    tags: ["analytics"],
    handler: async ({ db, input }) => {
      const r = resolveRange(input);
      const w = where(r, {}, [sql`type = 'click'`, sql`path = ${input.path}`, ...(input.device ? [sql`device = ${input.device}`] : [])]);
      const [tot] = (await db.execute(sql`select count(*)::int c, percentile_cont(0.5) within group (order by doc_h) mh, percentile_cont(0.5) within group (order by vw) mv from analytics_events where ${w}`)).rows;
      const els = (
        await db.execute(sql`select element->>'label' l, element->>'track' t, element->>'tag' g, count(*)::int c from analytics_events where ${w} and element is not null group by 1, 2, 3 order by c desc, l limit ${input.limit}`)
      ).rows;
      const pts = (await db.execute(sql`select x_pct, y_pct from analytics_events where ${w} and x_pct is not null and y_pct is not null order by created_at desc limit 5000`)).rows;
      return {
        path: input.path,
        totalClicks: n(tot?.c),
        elements: els.map((x) => ({ label: (x.l as string | null) ?? null, track: (x.t as string | null) ?? null, tag: (x.g as string | null) ?? null, clicks: n(x.c) })),
        points: pts.map((x) => ({ xPct: n(x.x_pct), yPct: n(x.y_pct) })),
        medianDocH: tot?.mh == null ? null : Math.round(n(tot.mh)),
        medianVw: tot?.mv == null ? null : Math.round(n(tot.mv)),
      };
    },
  }),
];
