import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, createDb, priceLists, prices, productCountries, productTranslations, productVariants, products, runMigrations } from "@snapremote/db";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping search tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("catalog search", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let staff: Record<string, string>;
  const RUN = String(Date.now());

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  async function addProduct(slug: string, names: Record<string, string>, country: string, opts: { approved?: boolean } = {}) {
    const [p] = await db.insert(products).values({ slug, status: "published", unit: "kg" }).returning();
    for (const [locale, name] of Object.entries(names)) await db.insert(productTranslations).values({ productId: p!.id, locale, name, approved: opts.approved ?? true });
    await db.insert(productCountries).values({ productId: p!.id, countryCode: country, available: true });
    const [v] = await db.insert(productVariants).values({ productId: p!.id, sku: `SKU-${slug}`, name: slug, active: true }).returning();
    const [pl] = await db.insert(priceLists).values({ name: `pl-${slug}`, currency: "EUR", countryCode: country, version: 1, status: "published", publishedAt: new Date() }).returning();
    await db.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: 500n, currency: "EUR" });
    return p!.id;
  }
  const search = async (q: string, country = "US", locale = "en") =>
    (await app.inject({ method: "GET", url: `/v1/catalog/search?q=${encodeURIComponent(q)}&country=${country}&locale=${locale}` })).json() as Json;
  const slugs = (r: Json) => (r.products as { slug: string }[]).map((p) => p.slug);
  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: "POST", url, payload: payload as object, headers });

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database srch_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/srch_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: "http://localhost:3000", devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false });
    staff = await tokenHeaders(["catalog:read", "catalog:write"]);
    await addProduct(`apple-${RUN}`, { en: "Red Apple", fa: "سیب قرمز", sv: "Rött äpple" }, "US");
    await addProduct(`rice-${RUN}`, { en: "Basmati Rice", fa: "برنج دودی" }, "US");
    await addProduct(`kebab-${RUN}`, { en: "Kebab Skewer", fa: "جوجه كباب" }, "US");
    await addProduct(`pear-${RUN}`, { en: "Green Pear" }, "US", { approved: false });
    await addProduct(`tea-${RUN}`, { en: "Persian Tea" }, "CA");
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await close?.();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`drop database if exists srch_${RUN} with (force)`);
      await admin.end();
    }
  });

  it("finds by English name, prefix and typo", async () => {
    expect(slugs(await search("apple"))).toEqual([`apple-${RUN}`]);
    expect(slugs(await search("bas"))).toEqual([`rice-${RUN}`]);
    expect(slugs(await search("aple"))).toContain(`apple-${RUN}`);
    expect(slugs(await search("red apple"))).toEqual([`apple-${RUN}`]);
  });

  it("finds Persian names, across Arabic/Persian letter variants and digits", async () => {
    expect(slugs(await search("سیب", "US", "fa"))).toEqual([`apple-${RUN}`]);
    expect(slugs(await search("سيب"))).toEqual([`apple-${RUN}`]); // Arabic ye
    expect(slugs(await search("کباب"))).toEqual([`kebab-${RUN}`]); // Persian kaf matches stored Arabic kaf
    expect(slugs(await search("جوجه كباب"))).toEqual([`kebab-${RUN}`]);
  });

  it("finds Swedish names without accents", async () => {
    expect(slugs(await search("rott apple", "US", "sv"))).toEqual([`apple-${RUN}`]);
    expect(slugs(await search("Rött äpple", "US", "sv"))).toEqual([`apple-${RUN}`]);
    expect(slugs(await search("rott"))).toEqual([`apple-${RUN}`]);
  });

  it("respects country scoping and approved translations", async () => {
    expect(slugs(await search("tea"))).toEqual([]);
    expect(slugs(await search("tea", "CA"))).toEqual([`tea-${RUN}`]);
    expect(slugs(await search("pear"))).toEqual([]);
  });

  it("uses staff-managed synonyms and transliterations, both directions, and reflects deletes", async () => {
    expect(slugs(await search("sib"))).toEqual([]);
    const made = await post("/v1/admin/search-synonyms", { term: "سيب", alias: "sib", kind: "transliteration" }, staff);
    expect(made.statusCode).toBe(200);
    expect(made.json().term).toBe("سیب"); // stored normalised
    expect((await post("/v1/admin/search-synonyms", { term: "sib", alias: "سیب" }, staff)).statusCode).toBe(409);
    expect(slugs(await search("sib"))).toEqual([`apple-${RUN}`]);
    expect(slugs(await search("سیب"))).toEqual([`apple-${RUN}`]);
    await post("/v1/admin/search-synonyms", { term: "pomme", alias: "apple" }, staff);
    expect(slugs(await search("pomme"))).toEqual([`apple-${RUN}`]);
    const list = (await app.inject({ method: "GET", url: "/v1/admin/search-synonyms?q=sib", headers: staff })).json() as Json;
    expect(list.synonyms).toHaveLength(1);
    expect((await app.inject({ method: "DELETE", url: `/v1/admin/search-synonyms/${list.synonyms[0].id}`, headers: staff })).statusCode).toBe(200);
    expect(slugs(await search("sib"))).toEqual([]);
    expect((await post("/v1/admin/search-synonyms", { term: "x", alias: "x" }, staff)).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/v1/admin/search-synonyms" })).statusCode).toBe(401);
  });

  it("re-indexes when a product's name changes", async () => {
    await search("rice");
    const [pt] = await db.select().from(productTranslations).where(eq(productTranslations.name, "Basmati Rice")).limit(1);
    await db.update(productTranslations).set({ name: "Jasmine Rice", updatedAt: new Date() }).where(eq(productTranslations.productId, pt!.productId));
    expect(slugs(await search("jasmine"))).toEqual([`rice-${RUN}`]);
  });

  it("records popular searches and offers them when nothing matches", async () => {
    await search("apple");
    await search("apple");
    const popular = (await app.inject({ method: "GET", url: "/v1/catalog/search/popular?country=US" })).json() as Json;
    expect(popular.queries[0]).toBe("apple");
    const none = await search("zzzzqqq");
    expect(none.total).toBe(0);
    expect(none.suggestions).toContain("apple");
  });

  it("stores legacy shop product requests idempotently and staff can list and resolve them", async () => {
    const body = { text: "Saffron threads", details: "Grade A", country: "US", locale: "en", idempotencyKey: `req-key-${RUN}` };
    const a = await post("/v1/catalog/product-requests", body);
    expect(a.statusCode).toBe(200);
    const again = await post("/v1/catalog/product-requests", body);
    expect(again.json()).toEqual({ id: a.json().id, replayed: true });
    expect((await post("/v1/catalog/product-requests", { ...body, text: "x" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/v1/admin/product-requests" })).statusCode).toBe(401);
    const reqStaff = await tokenHeaders(["requests:read", "requests:write"]);
    const list = (await app.inject({ method: "GET", url: "/v1/admin/product-requests?status=new", headers: reqStaff })).json() as Json;
    expect(list.requests.map((r: { productName: string }) => r.productName)).toContain("Saffron threads");
    const done = await post(`/v1/admin/product-requests/${a.json().id}`, { status: "added" }, reqStaff);
    expect(done.json().status).toBe("added");
    expect(done.json().resolvedAt).not.toBeNull();
  });
});
