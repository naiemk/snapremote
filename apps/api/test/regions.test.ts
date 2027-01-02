import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, countries, createDb, deliveryWindows, packageItems, packagePlanPrices, packagePlans, packageVersions, priceLists, prices, productCountries, productTranslations, productVariants, products, runMigrations } from "@snapremote/db";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { normalizeRules } from "../src/regions.js";

describe("normalizeRules", () => {
  it("defaults to nothing hidden in every region and ignores junk", () => {
    expect(normalizeRules(undefined).EU.hiddenProductIds).toEqual([]);
    expect(normalizeRules({ EU: { hiddenProductIds: ["a", "a", 3] }, XX: { hiddenProductIds: ["b"] } })).toEqual({
      NA: { hiddenProductIds: [] }, EU: { hiddenProductIds: ["a"] }, AE: { hiddenProductIds: [] }, TR: { hiddenProductIds: [] }, SE: { hiddenProductIds: [] },
    });
    expect(normalizeRules("garbage").NA.hiddenProductIds).toEqual([]);
  });
});

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping region tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

const BASE = "http://localhost:3000";

describe.skipIf(!(container ?? externalUrl))("region rules", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let admin: Record<string, string>;
  let reader: Record<string, string>;
  let secretId: string;
  let openId: string;
  let secretVariant: string;
  let openVariant: string;
  let usWindow: string;

  const call = (method: "GET" | "PUT" | "POST", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });

  async function product(slug: string) {
    const [p] = await db.insert(products).values({ slug, status: "published", unit: "each" }).returning();
    await db.insert(productTranslations).values({ productId: p!.id, locale: "en", name: slug, approved: true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode: "US", available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `SKU-${slug}`, name: slug, active: true }).returning();
    const [pl] = await db.insert(priceLists).values({ name: `pl-${slug}`, currency: "EUR", countryCode: "US", version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: 1500n, currency: "EUR" });
    return { id: p!.id, variant: v!.id };
  }

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, rateLimit: false });
    const mk = async (scopes: string[]) => {
      const t = generateToken();
      await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
      return { authorization: `Bearer ${t.token}` };
    };
    admin = await mk(["catalog:read", "catalog:write"]);
    reader = await mk(["catalog:read"]);
    const s = await product("region-secret");
    const o = await product("region-open");
    secretId = s.id; secretVariant = s.variant; openId = o.id; openVariant = o.variant;
    await db.update(countries).set({ enabled: true }).where(eq(countries.code, "US"));
    const ops = await mk(["areas:read", "areas:write", "countries:read", "countries:write"]);
    const res = await call("POST", "/v1/admin/service-areas", ops, { countryCode: "US", slug: "us-all", name: { en: "us-all" }, timezone: "UTC" });
    const area = res.json().id as string;
    await call("PUT", `/v1/admin/service-areas/${area}/delivery-days`, ops, { days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, cutoffTime: "23:59", leadDays: 0, active: true })) });
    await call("PUT", `/v1/admin/service-areas/${area}/delivery-windows`, ops, { windows: [{ label: "Morning", startsAt: "09:00", endsAt: "12:00", active: true }] });
    usWindow = (await db.select().from(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, area)))[0]!.id;
  }, 180_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  const slugs = async (qs: string) => ((await app.inject({ method: "GET", url: `/v1/catalog/products?country=US&locale=en${qs}` })).json().products as { slug: string }[]).map((p) => p.slug);

  it("rules default to empty, are admin-only, audited, and validated", async () => {
    const got = await call("GET", "/v1/admin/region-rules", reader);
    expect(got.statusCode).toBe(200);
    expect(got.json().rules.EU.hiddenProductIds).toEqual([]);
    expect((await call("PUT", "/v1/admin/region-rules", admin, { rules: { EU: { hiddenProductIds: ["00000000-0000-4000-8000-000000000000"] } } })).statusCode).toBe(400);
    expect((await call("PUT", "/v1/admin/region-rules", reader, { rules: { EU: { hiddenProductIds: [secretId] } } })).statusCode).toBe(403);
    expect((await call("PUT", "/v1/admin/region-rules", admin, { rules: { EU: { hiddenProductIds: ["nope"] } } })).statusCode).toBe(400);
    const put = await call("PUT", "/v1/admin/region-rules", admin, { rules: { EU: { hiddenProductIds: [secretId] } } });
    expect(put.statusCode).toBe(200);
    expect(put.json().rules.EU.hiddenProductIds).toEqual([secretId]);
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "region_rules.set"));
    expect(audits.length).toBe(1);
    expect((audits[0]!.before as { EU: { hiddenProductIds: string[] } }).EU.hiddenProductIds).toEqual([]);
  });

  it("hides the product only in the region it is hidden for", async () => {
    expect(await slugs("&region=EU")).toEqual(["region-open"]);
    expect(await slugs("")).toEqual(expect.arrayContaining(["region-open", "region-secret"]));
    expect(await slugs("&region=NA")).toEqual(expect.arrayContaining(["region-open", "region-secret"]));
    expect((await app.inject({ method: "GET", url: "/v1/catalog/products/region-secret?country=US&locale=en&region=EU" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/v1/catalog/products/region-secret?country=US&locale=en&region=NA" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/catalog/products/region-open?country=US&locale=en&region=EU" })).statusCode).toBe(200);
    const search = async (region: string) => ((await app.inject({ method: "GET", url: `/v1/catalog/search?q=region&country=US&locale=en&region=${region}` })).json().products as { slug: string }[] | undefined)?.map((p) => p.slug) ?? [];
    expect(await search("EU")).not.toContain("region-secret");
  });

  it("checkout refuses an item hidden for the basket's region", async () => {
    const g = await call("POST", "/v1/auth/sign-in/anonymous", {}, {});
    const h = { cookie: g.cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
    const set = await call("PUT", "/v1/cart/country", h, { countryCode: "US", region: "EU" });
    expect(set.statusCode).toBe(200);
    expect(set.json().region).toBe("EU");
    const rid = (await call("POST", "/v1/recipients", h, { name: "Jamie Carter", countryCode: "US", phone: "+12025550123" })).json().id as string;
    const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
    const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US", region: "EU", recipientId: rid, addressId: a.json().id, deliveryDate: date, windowId: usWindow });
    expect(added.statusCode).toBe(200);
    const cd = added.json().deliveries[0].id as string;
    const blocked = await call("POST", `/v1/cart/deliveries/${cd}/items`, h, { variantId: secretVariant, qty: 1 });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe("item_unavailable");
    expect((await call("POST", `/v1/cart/deliveries/${cd}/items`, h, { variantId: openVariant, qty: 1 })).statusCode).toBe(200);
    // Hidden after it was added: the quote refuses it too.
    await call("PUT", "/v1/admin/region-rules", admin, { rules: { EU: { hiddenProductIds: [secretId, openId] } } });
    const q = await call("POST", "/v1/checkout/quote", h, {});
    expect(q.statusCode).toBe(409);
    expect(q.json().code).toBe("item_unavailable");
    // The same basket in a region without the rule is fine for the catalog (region NA).
    expect((await call("PUT", "/v1/cart/country", h, { countryCode: "US", region: "NA" })).json().region).toBe("NA");
  });

  it("package-only baskets cannot get around region hiding (at add and at quote)", async () => {
    const [plan] = await db.insert(packagePlans).values({ slug: "region-pkg", size: "single", tier: "basic", cadence: "weekly", status: "published" }).returning();
    await db.insert(packagePlanPrices).values({ planId: plan!.id, countryCode: "US", currency: "EUR", priceMinor: 1000n });
    const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const [ver] = await db.insert(packageVersions).values({ planId: plan!.id, weekStart: date, status: "published", publishedAt: new Date() }).returning();
    await db.insert(packageItems).values({ versionId: ver!.id, variantId: secretVariant, qty: 1 });
    await call("PUT", "/v1/admin/region-rules", admin, { rules: { EU: { hiddenProductIds: [secretId] } } });
    const mkCart = async () => {
      const g = await call("POST", "/v1/auth/sign-in/anonymous", {}, {});
      const h = { cookie: g.cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
      const rid = (await call("POST", "/v1/recipients", h, { name: "Jamie Carter", countryCode: "US", phone: "+12025550123" })).json().id as string;
      const a = await call("POST", `/v1/recipients/${rid}/addresses`, h, { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } });
      const added = await call("POST", "/v1/cart/deliveries", h, { countryCode: "US", recipientId: rid, addressId: a.json().id, deliveryDate: date, windowId: usWindow });
      return { h, cd: added.json().deliveries[0].id as string };
    };
    // At add: the request carries the region, the basket had none.
    const a = await mkCart();
    const blocked = await call("PUT", `/v1/cart/deliveries/${a.cd}/package`, a.h, { packagePlanId: plan!.id, region: "EU" });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe("item_unavailable");
    // At quote: added while in NA, then the basket moves to EU.
    const b = await mkCart();
    expect((await call("PUT", `/v1/cart/deliveries/${b.cd}/package`, b.h, { packagePlanId: plan!.id, region: "NA" })).statusCode).toBe(200);
    await call("PUT", "/v1/cart/country", b.h, { countryCode: "US", region: "EU" });
    const q = await call("POST", "/v1/checkout/quote", b.h, {});
    expect(q.statusCode).toBe(409);
    expect(q.json().code).toBe("item_unavailable");
  });
});
