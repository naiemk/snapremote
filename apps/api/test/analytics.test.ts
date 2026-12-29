import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { analyticsEvents, apiTokens, createDb, runMigrations } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { ingestEvents, pruneAnalytics, recordServerEvent, visitorHashOf } from "../src/analytics/service.js";
import { generateToken } from "../src/auth/tokens.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping analytics tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

const UA = "Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0 UniqueUAMarker123";

describe.skipIf(!(container ?? externalUrl))("first-party analytics", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let reader: Record<string, string>;

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  const post = (events: unknown[], o: { ip?: string; ua?: string } = {}) =>
    app.inject({
      method: "POST",
      url: "/v1/analytics/events",
      remoteAddress: o.ip ?? "203.0.113.1",
      headers: { "content-type": "application/json", "user-agent": o.ua ?? UA },
      payload: { events },
    });
  const get = (path: string, h = reader) => app.inject({ method: "GET", url: `/v1/admin/analytics/${path}`, headers: h });
  const clear = () => db.execute(sql`delete from analytics_events`);

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", devMode: true, rateLimit: false });
    reader = await tokenHeaders(["analytics:read"]);
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  it("validates ingestion: empty, oversized batch, bad country, unknown type", async () => {
    const ok = { type: "pageview", path: "/" };
    expect((await post([])).statusCode).toBe(400);
    expect((await post(Array.from({ length: 51 }, () => ok))).statusCode).toBe(400);
    expect((await post([{ ...ok, country: "XX9" }])).statusCode).toBe(400);
    expect((await post([{ ...ok, type: "keylog" }])).statusCode).toBe(400);
    const good = await post([{ ...ok, country: "SE", locale: "sv" }], { ip: "203.0.113.2" });
    expect(good.statusCode).toBe(200);
    expect(good.json()).toEqual({ accepted: 1, dropped: 0 });
  });

  it("drops bots without storing anything", async () => {
    await clear();
    const r = await post([{ type: "pageview", path: "/" }], { ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" });
    expect(r.json()).toEqual({ accepted: 0, dropped: 1 });
    expect(await db.select().from(analyticsEvents)).toHaveLength(0);
  });

  it("rate-limits per IP (300 a minute) even when the user agent rotates", async () => {
    let last = 0;
    for (let i = 0; i < 305; i++) last = (await post([{ type: "pageview", path: "/rl" }], { ip: "203.0.113.50", ua: `Mozilla/5.0 Chrome/${i} RotatingUA` })).statusCode;
    expect(last).toBe(429);
    // Another IP is unaffected.
    expect((await post([{ type: "pageview", path: "/rl" }], { ip: "203.0.113.51" })).statusCode).toBe(200);
  }, 60_000);

  it("refuses reserved event names and the /server path from the public endpoint", async () => {
    const o = { ip: "203.0.113.60" };
    expect((await post([{ type: "event", name: "paid", path: "/" }], o)).statusCode).toBe(400);
    expect((await post([{ type: "event", name: "order_placed", path: "/" }], o)).statusCode).toBe(400);
    expect((await post([{ type: "event", name: "add_to_cart", path: "/server" }], o)).statusCode).toBe(400);
    expect((await post([{ type: "event", name: "add_to_cart", path: "/p/rose" }], o)).statusCode).toBe(200);
  });

  it("never stores a user id on client events, and drops labels without a track id", async () => {
    await clear();
    await post(
      [
        { type: "click", path: "/checkout", element: { label: "Ali Rezaei, 12 Main St", tag: "button" } },
        { type: "click", path: "/checkout", element: { label: "Pay now", tag: "button", track: "pay" } },
      ],
      { ip: "198.51.100.95" },
    );
    const rows = await db.select().from(analyticsEvents);
    expect(rows.every((r) => r.userId === null && r.source === "client")).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/Rezaei|Main St/);
    expect(rows.map((r) => (r.element as { label?: string }).label)).toEqual([undefined, "Pay now"]);
  });

  it("never stores the IP or the user agent, hashes the visitor and keeps a session under 30 minutes", async () => {
    await clear();
    const o = { ip: "198.51.100.77" };
    await post([{ type: "pageview", path: "/a" }], o);
    await post([{ type: "click", path: "/a", element: { label: "Go", tag: "a" }, xPct: 10, yPct: 20, docH: 1000, vw: 360 }], o);
    const rows = await db.select().from(analyticsEvents);
    expect(rows).toHaveLength(2);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain("198.51.100.77");
    expect(dump).not.toContain("UniqueUAMarker123");
    expect(dump).not.toContain("Chrome");
    expect(rows[0]!.visitorHash).toMatch(/^[0-9a-f]{32}$/);
    expect(rows[0]!.sessionId).toBe(rows[1]!.sessionId);
    // A gap over 30 minutes starts a new session.
    await db.update(analyticsEvents).set({ createdAt: new Date(Date.now() - 31 * 60_000) });
    await post([{ type: "pageview", path: "/b" }], o);
    const [latest] = await db.select().from(analyticsEvents).where(eq(analyticsEvents.path, "/b"));
    expect(latest!.sessionId).not.toBe(rows[0]!.sessionId);
    // A different visitor never shares it.
    await post([{ type: "pageview", path: "/c" }], { ip: "198.51.100.78" });
    const [other] = await db.select().from(analyticsEvents).where(eq(analyticsEvents.path, "/c"));
    expect(other!.visitorHash).not.toBe(latest!.visitorHash);
  });

  it("scrubs labels and never records input values", async () => {
    await clear();
    const o = { ip: "198.51.100.90" };
    await post(
      [
        { type: "click", path: "/x", element: { label: "Mail bob@example.com or call +46 70 123 4567, order 1234567 now", tag: "button", track: "contact" } },
        { type: "click", path: "/x", element: { label: "typed secret value", tag: "input", track: "field" } },
        { type: "click", path: "/t/abcdef123456secrettoken", element: { label: "x", tag: "a", href: "/confirm/sometoken?x=1" } },
      ],
      o,
    );
    const rows = await db.select().from(analyticsEvents);
    const labels = rows.map((r) => (r.element as { label?: string } | null)?.label);
    expect(labels[0]).toBeTruthy();
    expect(labels[0]).not.toMatch(/bob|example|4567|1234567|\+46/);
    expect(labels[1]).toBeUndefined();
    expect(JSON.stringify(rows)).not.toMatch(/secrettoken|sometoken|typed secret/);
  });

  it("paid server event joins the session of the order_placed row; client rows keep no user id", async () => {
    await clear();
    const client = { ip: "198.51.100.120", userAgent: UA, host: "shop.test", resolveUserId: async () => "00000000-0000-0000-0000-000000000001" };
    await ingestEvents(db, client, [{ type: "pageview", path: "/", country: "SE", locale: "sv" }]);
    await recordServerEvent(db, { name: "order_placed", userId: null, client, props: { orderId: "ord-1" } });
    await recordServerEvent(db, { name: "paid", userId: null, props: { orderId: "ord-1" } });
    const rows = await db.select().from(analyticsEvents).orderBy(analyticsEvents.id);
    const [pv, placed, paid] = rows;
    expect(placed!.source).toBe("server");
    expect(paid).toMatchObject({ source: "server", sessionId: pv!.sessionId, visitorHash: placed!.visitorHash, country: "SE", locale: "sv" });
    expect(visitorHashOf(client)).toBe(placed!.visitorHash);
  });

  describe("read routes on seeded events", () => {
    const now = Date.now();
    let seq = 0;
    const ev = (session: string, o: Partial<typeof analyticsEvents.$inferInsert> & { at: number }) => {
      const { at, ...rest } = o;
      return { visitorHash: `v-${session}`, sessionId: session, type: "event" as const, path: "/", device: "desktop" as const, createdAt: new Date(now - 3_600_000 + at * 1000 + ++seq), ...rest };
    };
    beforeAll(async () => {
      await clear();
      const us = { country: "US", locale: "en", device: "mobile" as const };
      const se = { country: "SE", locale: "sv" };
      await db.insert(analyticsEvents).values([
        // S1: the whole funnel. order_placed and paid are server events with no country of their own.
        ev("S1", { at: 0, type: "pageview", ...us }),
        ev("S1", { at: 1, type: "pageview", path: "/p/rose", ...us }),
        ev("S1", { at: 2, name: "product_view", path: "/p/rose", props: { slug: "rose" }, ...us }),
        ev("S1", { at: 3, name: "add_to_cart", path: "/p/rose", props: { slug: "rose" }, ...us }),
        ev("S1", { at: 4, name: "begin_checkout", path: "/checkout", ...us }),
        ev("S1", { at: 5, source: "server", name: "order_placed", path: "/server", props: { orderId: "o1" } }),
        ev("S1", { at: 6, source: "server", name: "paid", path: "/server", props: { orderId: "o1" } }),
        // S2: stops at add_to_cart
        ev("S2", { at: 0, type: "pageview", ...us }),
        ev("S2", { at: 1, name: "product_view", props: { slug: "rose" }, ...us }),
        ev("S2", { at: 2, name: "add_to_cart", props: { slug: "rose" }, ...us }),
        // S3: SE, product view of tulip
        ev("S3", { at: 0, type: "pageview", ...se }),
        ev("S3", { at: 1, name: "product_view", props: { slug: "tulip" }, ...se }),
        // S4: SE, pageview only
        ev("S4", { at: 0, type: "pageview", ...se }),
        // S5: TR tablet, add_to_cart happened BEFORE product_view, so it does not count as a funnel step
        ev("S5", { at: 0, type: "pageview", path: "/c/veg", country: "TR", locale: "tr", device: "tablet" }),
        ev("S5", { at: 1, name: "add_to_cart", props: { slug: "orchid" }, country: "TR", locale: "tr", device: "tablet" }),
        ev("S5", { at: 2, name: "product_view", props: { slug: "orchid" }, country: "TR", locale: "tr", device: "tablet" }),
        // clicks on "/"
        ev("C1", { at: 0, type: "click", device: "mobile", element: { label: "Add to cart", track: "add-to-cart", tag: "button" }, xPct: 10, yPct: 20, docH: 2000, vw: 360 }),
        ev("C2", { at: 0, type: "click", device: "mobile", element: { label: "Add to cart", track: "add-to-cart", tag: "button" }, xPct: 11, yPct: 21, docH: 2200, vw: 360 }),
        ev("C3", { at: 0, type: "click", device: "mobile", element: { label: "Add to cart", track: "add-to-cart", tag: "button" }, xPct: 12, yPct: 22, docH: 2400, vw: 390 }),
        ev("C4", { at: 0, type: "click", device: "mobile", element: { label: "Home", tag: "a" }, xPct: 50, yPct: 5, docH: 3000, vw: 414 }),
        ev("C5", { at: 0, type: "click", device: "desktop", element: { label: "Desk", tag: "a" }, xPct: 90, yPct: 90, docH: 9999, vw: 1440 }),
      ]);
    });

    it("needs analytics:read", async () => {
      expect((await get("overview", await tokenHeaders(["audit:read"]))).statusCode).toBe(403);
      expect((await app.inject({ method: "GET", url: "/v1/admin/analytics/overview" })).statusCode).toBe(401);
    });

    it("overview counts visitors, sessions, pageviews and breakdowns", async () => {
      const o = (await get("overview?range=7d")).json();
      expect(o.pageviews).toBe(6);
      expect(o.sessions).toBe(10); // S1-S5 plus C1-C5
      expect(o.byCountry).toEqual(expect.arrayContaining([{ country: "US", count: 3 }, { country: "SE", count: 2 }, { country: "TR", count: 1 }]));
      expect(o.byDevice).toEqual(expect.arrayContaining([{ device: "mobile", count: 3 }, { device: "desktop", count: 2 }, { device: "tablet", count: 1 }]));
      expect(o.byDay.reduce((a: number, d: { pageviews: number }) => a + d.pageviews, 0)).toBe(6);
      const se = (await get("overview?range=7d&country=SE")).json();
      expect(se.pageviews).toBe(2);
      expect(se.sessions).toBe(2);
    });

    it("funnel is ordered per session, with conversion and a country filter", async () => {
      const f = (await get("funnel?range=7d")).json();
      expect(f.steps.map((s: { step: string }) => s.step)).toEqual(["pageview", "product_view", "add_to_cart", "begin_checkout", "order_placed", "paid"]);
      expect(f.steps.map((s: { sessions: number }) => s.sessions)).toEqual([5, 4, 2, 1, 1, 1]);
      expect(f.steps[1]).toMatchObject({ pctOfFirst: 80, pctOfPrevious: 80 });
      expect(f.steps[2]).toMatchObject({ pctOfFirst: 40, pctOfPrevious: 50 });
      const us = (await get("funnel?range=7d&country=US")).json();
      expect(us.steps.map((s: { sessions: number }) => s.sessions)).toEqual([2, 2, 2, 1, 1, 1]);
      const se = (await get("funnel?range=7d&country=SE")).json();
      expect(se.steps.map((s: { sessions: number }) => s.sessions)).toEqual([2, 1, 0, 0, 0, 0]);
    });

    it("top pages and top products", async () => {
      const pages = (await get("top-pages?range=7d")).json().pages;
      expect(pages[0]).toEqual({ path: "/", views: 4, visitors: 4 });
      expect(pages).toEqual(expect.arrayContaining([{ path: "/p/rose", views: 1, visitors: 1 }, { path: "/c/veg", views: 1, visitors: 1 }]));
      const products = (await get("top-products?range=7d")).json().products;
      expect(products).toEqual([
        { product: "rose", views: 2, addToCart: 2, purchases: 0 },
        { product: "orchid", views: 1, addToCart: 1, purchases: 0 },
        { product: "tulip", views: 1, addToCart: 0, purchases: 0 },
      ]);
    });

    it("clicks: top elements, points and medians, filtered by device", async () => {
      const c = (await get("clicks?path=%2F&range=7d&device=mobile")).json();
      expect(c.totalClicks).toBe(4);
      expect(c.elements[0]).toEqual({ label: "Add to cart", track: "add-to-cart", tag: "button", clicks: 3 });
      expect(c.points).toHaveLength(4);
      expect(c.medianDocH).toBe(2300);
      expect(c.medianVw).toBe(375);
      const all = (await get("clicks?path=%2F&range=7d")).json();
      expect(all.totalClicks).toBe(5);
    });

    it("retention deletes only rows older than 180 days", async () => {
      await db.insert(analyticsEvents).values([
        { visitorHash: "old", sessionId: "old", type: "pageview", path: "/old", device: "desktop", createdAt: new Date(Date.now() - 181 * 86_400_000) },
        { visitorHash: "recent", sessionId: "recent", type: "pageview", path: "/recent", device: "desktop", createdAt: new Date(Date.now() - 179 * 86_400_000) },
      ]);
      expect(await pruneAnalytics(db)).toBe(1);
      const left = await db.select().from(analyticsEvents).where(sql`${analyticsEvents.sessionId} in ('old','recent')`);
      expect(left.map((r) => r.sessionId)).toEqual(["recent"]);
    });
  });
});
