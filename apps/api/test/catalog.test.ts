import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, countries, createDb, runMigrations } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { toolList } from "../src/mcp.js";
import { routeImpls } from "../src/routes/index.js";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping integration tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "sr-uploads-"));

describe.skipIf(!(container ?? externalUrl))("catalog, media, public browse", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let writer: Record<string, string>;
  let reader: Record<string, string>;
  let mediaWriter: Record<string, string>;
  let opsLike: Record<string, string>;

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", devMode: true, rateLimit: false });
    writer = await tokenHeaders(["catalog:read", "catalog:write", "media:write", "pricing:propose", "pricing:publish"]);
    opsLike = await tokenHeaders(["catalog:read", "catalog:write", "media:write"]);
    reader = await tokenHeaders(["catalog:read"]);
    mediaWriter = await tokenHeaders(["media:write"]);
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, headers = writer) =>
    app.inject({ method, url, payload: payload as object, headers });

  async function png(w: number, h: number) {
    return sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();
  }
  async function multipart(buf: Buffer, filename: string, type: string, fields: Record<string, string> = {}) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    fd.append("file", new Blob([new Uint8Array(buf)], { type }), filename);
    const res = new Response(fd);
    return { payload: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type")! };
  }
  async function upload(buf: Buffer, filename = "a.png", type = "image/png", fields: Record<string, string> = {}, headers = writer) {
    const m = await multipart(buf, filename, type, fields);
    return app.inject({ method: "POST", url: "/v1/admin/media", payload: m.payload, headers: { ...headers, "content-type": m.contentType } });
  }

  let priceListId: string;
  let categoryId: string;

  it("enforces scopes", async () => {
    expect((await app.inject({ url: "/v1/admin/products" })).statusCode).toBe(401);
    expect((await call("GET", "/v1/admin/products", undefined, reader)).statusCode).toBe(200);
    expect((await call("POST", "/v1/admin/categories", { slug: "x", name: { en: "X" } }, reader)).statusCode).toBe(403);
    expect((await call("GET", "/v1/admin/products", undefined, mediaWriter)).statusCode).toBe(403);
    const m = await multipart(await png(10, 10), "a.png", "image/png");
    const res = await app.inject({ method: "POST", url: "/v1/admin/media", payload: m.payload, headers: { ...reader, "content-type": m.contentType } });
    expect(res.statusCode).toBe(403);
  });

  it("manages categories and price lists", async () => {
    const cat = await call("POST", "/v1/admin/categories", { slug: "pantry", name: { en: "Pantry", sv: "Skafferi" } });
    expect(cat.statusCode).toBe(200);
    categoryId = cat.json().id;
    expect((await call("POST", "/v1/admin/categories", { slug: "pantry", name: { en: "dup" } })).statusCode).toBe(409);
    const upd = await call("PATCH", `/v1/admin/categories/${categoryId}`, { sort: 3 });
    expect(upd.json().sort).toBe(3);
    const pl = await call("POST", "/v1/admin/price-lists", { name: "USD global", currency: "EUR" });
    expect(pl.statusCode).toBe(200);
    priceListId = pl.json().id;
    expect(pl.json().status).toBe("draft");
    expect((await call("POST", "/v1/admin/price-lists", { name: "x", currency: "EUR" }, opsLike)).statusCode).toBe(403);
    expect((await call("GET", "/v1/admin/price-lists")).json().priceLists.length).toBeGreaterThan(0);
  });

  let productId: string;
  let variantId: string;
  it("creates a product with translations, countries, variant and price; audits mutations", async () => {
    const res = await call("POST", "/v1/admin/products", {
      slug: "olive-oil",
      categoryId,
      unit: "pcs",
      translations: [
        { locale: "en", name: "Olive oil", description: "Cold pressed" },
        { locale: "sv", name: "Olivolja" },
      ],
      countries: ["US", "SE"],
      variants: [{ sku: "OIL-500", name: { en: "500 ml" }, weightG: 460 }],
    });
    expect(res.statusCode).toBe(200);
    const p = res.json();
    productId = p.id;
    variantId = p.variants[0].id;
    expect(p.status).toBe("draft");
    expect(p.countries).toEqual(["SE", "US"]);
    expect((await call("POST", "/v1/admin/products", { slug: "olive-oil" })).statusCode).toBe(409);

    const priced = await call("PUT", `/v1/admin/variants/${variantId}/prices/${priceListId}`, { amountMinor: 899 });
    expect(priced.json().prices).toEqual([{ priceListId, amountMinor: 899, compareAtMinor: null, currency: "EUR" }]);
    expect((await call("PUT", `/v1/admin/variants/${variantId}/prices/${priceListId}`, { amountMinor: 1 }, opsLike)).statusCode).toBe(403);
    expect((await call("DELETE", `/v1/admin/variants/${variantId}/prices/${priceListId}`, undefined, opsLike)).statusCode).toBe(403);
    expect((await call("POST", `/v1/admin/price-lists/${priceListId}/publish`, undefined, opsLike)).statusCode).toBe(403);
    const pubList = await call("POST", `/v1/admin/price-lists/${priceListId}/publish`);
    expect(pubList.json()).toMatchObject({ status: "published", version: 2 });
    // a published list is live: editing it needs pricing:publish (the writer key holds it; a proposer does not)
    const proposerKey = await tokenHeaders(["pricing:read", "pricing:propose"]);
    expect((await call("PUT", `/v1/admin/variants/${variantId}/prices/${priceListId}`, { amountMinor: 1 }, proposerKey)).statusCode).toBe(403);
    expect((await call("DELETE", `/v1/admin/variants/${variantId}/prices/${priceListId}`, undefined, proposerKey)).statusCode).toBe(403);
    const livePrice = await call("PUT", `/v1/admin/variants/${variantId}/prices/${priceListId}`, { amountMinor: 899 });
    expect(livePrice.statusCode).toBe(200);
    expect(livePrice.json().prices).toEqual([{ priceListId, amountMinor: 899, compareAtMinor: null, currency: "EUR" }]);
    expect((await call("POST", `/v1/admin/price-lists/${priceListId}/publish`)).statusCode).toBe(409);

    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, productId));
    expect(audits.map((a) => a.action)).toContain("product.create");
  });

  it("optimistic lock on update", async () => {
    const cur = (await call("GET", `/v1/admin/products/${productId}`)).json();
    const ok = await call("PATCH", `/v1/admin/products/${productId}`, { version: cur.version, essential: true, translations: [{ locale: "fa", name: "روغن زیتون" }] });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().version).toBe(cur.version + 1);
    expect(ok.json().translations.map((t: { locale: string }) => t.locale)).toEqual(["en", "sv", "fa"]);
    const stale = await call("PATCH", `/v1/admin/products/${productId}`, { version: cur.version, essential: false });
    expect(stale.statusCode).toBe(409);
  });

  const pub = (qs: string) => app.inject({ url: `/v1/catalog/products?${qs}` });

  it("hides drafts, publishes only complete products, filters by country, falls back by locale", async () => {
    expect((await pub("country=US&locale=en")).json().total).toBe(0);
    expect((await app.inject({ url: "/v1/catalog/products/olive-oil?country=US" })).statusCode).toBe(404);

    // incomplete product cannot be published
    const bare = await call("POST", "/v1/admin/products", { slug: "bare", translations: [{ locale: "en", name: "Bare" }] });
    const fail = await call("POST", `/v1/admin/products/${bare.json().id}/publish`);
    expect(fail.statusCode).toBe(422);
    expect(fail.json().title).toContain("country");

    expect((await call("POST", `/v1/admin/products/${productId}/publish`)).json().status).toBe("published");

    const us = (await pub("country=US&locale=en")).json();
    expect(us.total).toBe(1);
    expect(us.products[0]).toMatchObject({ slug: "olive-oil", name: "Olive oil", locale: "en", priceFrom: { amountMinor: 899, currency: "EUR" }, category: { slug: "pantry", name: "Pantry" } });
    expect((await pub("country=SE&locale=sv")).json().products[0].name).toBe("Olivolja");
    // no tr translation: falls back to English
    expect((await pub("country=SE&locale=tr")).json().products[0]).toMatchObject({ name: "Olive oil", locale: "en" });
    // not available in Turkey
    expect((await pub("country=TR&locale=en")).json().total).toBe(0);
    expect((await app.inject({ url: "/v1/catalog/products/olive-oil?country=TR" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/v1/catalog/products/olive-oil?country=US&locale=en" })).json().variants[0].price.amountMinor).toBe(899);

    // search and category filters
    expect((await pub("country=US&q=olive")).json().total).toBe(1);
    expect((await pub("country=US&q=zzz")).json().total).toBe(0);
    expect((await pub("country=US&category=pantry")).json().total).toBe(1);
    expect((await pub("country=US&category=nope")).json().total).toBe(0);
    const cats = (await app.inject({ url: "/v1/catalog/categories?country=SE&locale=sv" })).json().categories;
    expect(cats).toEqual([expect.objectContaining({ slug: "pantry", name: "Skafferi", productCount: 1 })]);
    expect((await app.inject({ url: "/v1/catalog/categories?country=TR" })).json().categories).toEqual([]);

    // availability change and unpublish take effect immediately
    await call("PATCH", `/v1/admin/products/${productId}`, { countries: ["US"] });
    expect((await pub("country=SE&locale=sv")).json().total).toBe(0);
    await call("POST", `/v1/admin/products/${productId}/unpublish`);
    expect((await pub("country=US")).json().total).toBe(0);
    await call("POST", `/v1/admin/products/${productId}/publish`);
    expect((await pub("country=US")).json().total).toBe(1);
  });

  it("country-specific price list wins; unapproved translations stay hidden", async () => {
    const se = await call("POST", "/v1/admin/price-lists", { name: "Sweden USD", currency: "EUR", countryCode: "SE" });
    await call("PATCH", `/v1/admin/products/${productId}`, { countries: ["US", "SE"] });
    await call("PUT", `/v1/admin/variants/${variantId}/prices/${se.json().id}`, { amountMinor: 9900 });
    await call("POST", `/v1/admin/price-lists/${se.json().id}/publish`);
    expect((await pub("country=SE&locale=sv")).json().products[0].priceFrom).toEqual({ amountMinor: 9900, currency: "EUR" });
    // The global list still prices the US.
    expect((await pub("country=US")).json().products[0].priceFrom.amountMinor).not.toBe(9900);

    const draft = await call("POST", "/v1/admin/products", { slug: "machine", translations: [{ locale: "en", name: "Machine", approved: false }], countries: ["US"], variants: [{ sku: "M-1" }] });
    const v = draft.json().variants[0].id;
    const dl = (await call("POST", "/v1/admin/price-lists", { name: "scratch", currency: "EUR" })).json().id;
    await call("PUT", `/v1/admin/variants/${v}/prices/${dl}`, { amountMinor: 100 });
    expect((await call("POST", `/v1/admin/products/${draft.json().id}/publish`)).statusCode).toBe(422);
  });

  it("uploads images, resizes to webp renditions, serves and attaches them", async () => {
    const res = await upload(await png(2000, 1500), "big.png", "image/png", { alt: JSON.stringify({ en: "A jar" }) });
    expect(res.statusCode).toBe(200);
    const m = res.json();
    expect(Object.keys(m.urls).sort()).toEqual(["1280", "320", "640"]);
    for (const [size, w] of [["320", 320], ["640", 640], ["1280", 1280]] as const) {
      const img = await app.inject({ url: `/v1/media/${m.id}/${size}` });
      expect(img.statusCode).toBe(200);
      expect(img.headers["content-type"]).toBe("image/webp");
      const meta = await sharp(img.rawPayload).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(w);
    }
    // small images are never enlarged
    const small = (await upload(await png(100, 80))).json();
    expect((await sharp((await app.inject({ url: `/v1/media/${small.id}/1280` })).rawPayload).metadata()).width).toBe(100);
    expect((await app.inject({ url: `/v1/media/${m.id}/999` })).statusCode).toBe(404);
    expect((await app.inject({ url: "/v1/media/not-a-uuid/320" })).statusCode).toBe(404);

    const set = await call("PUT", `/v1/admin/products/${productId}/media`, { mediaIds: [small.id, m.id] }, writer);
    expect(set.statusCode).toBe(200);
    expect(set.json().images.map((i: { id: string }) => i.id)).toEqual([small.id, m.id]);
    const reordered = await call("PUT", `/v1/admin/products/${productId}/media`, { mediaIds: [m.id] });
    expect(reordered.json().images.map((i: { id: string }) => i.id)).toEqual([m.id]);
    const shown = (await pub("country=US")).json().products[0];
    expect(shown.images[0].urls["320"]).toBe(`/v1/media/${m.id}/320`);
    expect((await call("GET", `/v1/admin/media?unattached=true`)).json().media.map((x: { id: string }) => x.id)).toContain(small.id);
    expect((await call("DELETE", `/v1/admin/media/${small.id}`)).json().deleted).toBe(true);
    expect((await app.inject({ url: `/v1/media/${small.id}/320` })).statusCode).toBe(404);
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, m.id));
    expect(audits.map((a) => a.action)).toContain("media.upload");
  });

  it("rejects non-images, fake images and files over 10 MB", async () => {
    expect((await upload(Buffer.from("hello"), "a.txt", "text/plain")).statusCode).toBe(400);
    expect((await upload(Buffer.from("not really a png"), "a.png", "image/png")).statusCode).toBe(400);
    const big = Buffer.alloc(10 * 1024 * 1024 + 1024, 1);
    expect((await upload(big, "big.png", "image/png")).statusCode).toBe(413);
  });

  it("uploads through the MCP-facing base64 route", async () => {
    const res = await call("POST", "/v1/admin/media/base64", { dataBase64: (await png(50, 50)).toString("base64"), productId });
    expect(res.statusCode).toBe(200);
    expect(res.json().productId).toBe(productId);
    expect((await call("POST", "/v1/admin/media/base64", { dataBase64: Buffer.from("x").toString("base64") })).statusCode).toBe(400);
  });

  it("exposes every catalog action as an MCP tool", () => {
    const principal = { type: "token", id: "x", email: null, roles: [], scopes: ["catalog:read", "catalog:write", "media:write", "pricing:propose"] } as never;
    const names = toolList(routeImpls, principal).map((t) => t.name);
    for (const n of ["create_product", "update_product", "publish_product", "set_variant_price", "upload_media", "set_product_media", "browse_products", "create_category"]) {
      expect(names).toContain(n);
    }
    expect(toolList(routeImpls, null).map((t) => t.name)).toEqual(expect.arrayContaining(["browse_products", "browse_product", "browse_categories"]));
    expect(toolList(routeImpls, null).map((t) => t.name)).not.toContain("create_product");
  });

  it("rejects category cycles and survives an existing one", async () => {
    const mk = async (slug: string, parentId?: string) => (await call("POST", "/v1/admin/categories", { slug, name: { en: slug }, parentId })).json().id as string;
    const a = await mk("cyc-a");
    const b = await mk("cyc-b", a);
    const c = await mk("cyc-c", b);
    expect((await call("PATCH", `/v1/admin/categories/${a}`, { parentId: b })).statusCode).toBe(400);
    expect((await call("PATCH", `/v1/admin/categories/${a}`, { parentId: c })).statusCode).toBe(400);
    expect((await call("PATCH", `/v1/admin/categories/${a}`, { parentId: a })).statusCode).toBe(400);
    // force a cycle straight in the DB: the public tree must still answer
    await db.execute(sql`update categories set parent_id = ${b} where id = ${a}`);
    expect((await app.inject({ url: "/v1/catalog/categories?country=US" })).statusCode).toBe(200);
    await db.execute(sql`update categories set parent_id = null where id = ${a}`);
  });

  it("two concurrent updates with the same version: one wins, one gets 409", async () => {
    const cur = (await call("GET", `/v1/admin/products/${productId}`)).json();
    const rs = await Promise.all([
      call("PATCH", `/v1/admin/products/${productId}`, { version: cur.version, perishable: true }),
      call("PATCH", `/v1/admin/products/${productId}`, { version: cur.version, perishable: false }),
    ]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await call("GET", `/v1/admin/products/${productId}`)).json().version).toBe(cur.version + 1);
  });

  it("prices every variant of a product from one price list", async () => {
    const p = (await call("POST", "/v1/admin/products", { slug: "one-list", translations: [{ locale: "en", name: "One list" }], countries: ["US"], variants: [{ sku: "OL-1" }, { sku: "OL-2" }] })).json();
    const [v1, v2] = p.variants.map((v: { id: string }) => v.id);
    const lo = (await call("POST", "/v1/admin/price-lists", { name: "OL-lo", currency: "EUR", countryCode: "US" })).json().id;
    const hi = (await call("POST", "/v1/admin/price-lists", { name: "OL-hi", currency: "EUR" })).json().id;
    await call("PUT", `/v1/admin/variants/${v1}/prices/${lo}`, { amountMinor: 500 });
    await call("PUT", `/v1/admin/variants/${v2}/prices/${hi}`, { amountMinor: 100 });
    await call("PUT", `/v1/admin/variants/${v1}/prices/${hi}`, { amountMinor: 900 });
    await call("POST", `/v1/admin/price-lists/${lo}/publish`);
    await call("POST", `/v1/admin/price-lists/${hi}/publish`);
    await call("POST", `/v1/admin/products/${p.id}/publish`);
    const shown = (await app.inject({ url: "/v1/catalog/products/one-list?country=US" })).json();
    // the US list wins and only prices v1; v2 is not mixed in from the global list
    expect(shown.variants.map((v: { sku: string; price: { amountMinor: number } }) => [v.sku, v.price.amountMinor])).toEqual([["OL-1", 500]]);
    await call("DELETE", `/v1/admin/products/${p.id}`);
  });

  it("lists deals with was-price and percent off, biggest discount first", async () => {
    const mk = async (slug: string, sku: string) => (await call("POST", "/v1/admin/products", { slug, translations: [{ locale: "en", name: slug, approved: true }], countries: ["US"], variants: [{ sku }] })).json();
    const a = await mk("deal-a", "DL-A");
    const b = await mk("deal-b", "DL-B");
    const c = await mk("deal-c", "DL-C");
    const list = (await call("POST", "/v1/admin/price-lists", { name: "DL", currency: "EUR", countryCode: "US" })).json().id;
    expect((await call("PUT", `/v1/admin/variants/${a.variants[0].id}/prices/${list}`, { amountMinor: 800, compareAtMinor: 800 })).statusCode).toBe(400);
    await call("PUT", `/v1/admin/variants/${a.variants[0].id}/prices/${list}`, { amountMinor: 800, compareAtMinor: 1000 });
    await call("PUT", `/v1/admin/variants/${b.variants[0].id}/prices/${list}`, { amountMinor: 500, compareAtMinor: 1000 });
    await call("PUT", `/v1/admin/variants/${c.variants[0].id}/prices/${list}`, { amountMinor: 300 });
    await call("POST", `/v1/admin/price-lists/${list}/publish`);
    for (const p of [a, b, c]) await call("POST", `/v1/admin/products/${p.id}/publish`);
    const deals = (await pub("country=US&locale=en&onSale=true&sort=discount")).json();
    expect(deals.products.map((p: { slug: string }) => p.slug)).toEqual(["deal-b", "deal-a"]);
    expect(deals.products.map((p: { discountPct: number }) => p.discountPct)).toEqual([50, 20]);
    expect(deals.products[0].compareAtFrom.amountMinor).toBe(1000);
    expect(deals.total).toBe(2);
    const plain = (await app.inject({ url: "/v1/catalog/products/deal-c?country=US" })).json();
    expect(plain.discountPct).toBeNull();
    for (const p of [a, b, c]) await call("DELETE", `/v1/admin/products/${p.id}`);
  });

  it("a disabled country shows nothing through REST and MCP", async () => {
    const seen = async () => (await app.inject({ url: "/v1/catalog/products?country=SE&locale=sv" })).json().total as number;
    expect(await seen()).toBeGreaterThan(0);
    await db.update(countries).set({ enabled: false }).where(eq(countries.code, "SE"));
    try {
      expect(await seen()).toBe(0);
      expect((await app.inject({ url: "/v1/catalog/products/olive-oil?country=SE" })).statusCode).toBe(404);
      expect((await app.inject({ url: "/v1/catalog/categories?country=SE" })).json().categories).toEqual([]);
      const mcp = async (name: string, args: object) =>
        (await app.inject({ method: "POST", url: "/mcp", headers: { ...reader, "content-type": "application/json", accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json();
      const r = await mcp("browse_products", { country: "SE", locale: "sv" });
      expect(r.result.structuredContent.total).toBe(0);
      expect((await mcp("browse_product", { slug: "olive-oil", country: "SE" })).result.isError).toBe(true);
    } finally {
      await db.update(countries).set({ enabled: true }).where(eq(countries.code, "SE"));
    }
    expect(await seen()).toBeGreaterThan(0);
  });

  it("publish_price_list is an MCP tool for a key holding pricing:publish, refused without it", async () => {
    const rpc = async (headers: Record<string, string>, method: string, params: object) =>
      (await app.inject({ method: "POST", url: "/mcp", headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params } })).json();
    const tools = (await rpc(writer, "tools/list", {})).result.tools.map((t: { name: string }) => t.name);
    expect(tools).toContain("publish_price_list");
    const draft = await call("POST", "/v1/admin/price-lists", { name: "MCP publish test", currency: "EUR" });
    expect(draft.statusCode).toBe(200);
    const proposer = await tokenHeaders(["pricing:read", "pricing:propose"]);
    const denied = await rpc(proposer, "tools/call", { name: "publish_price_list", arguments: { id: draft.json().id } });
    expect(denied.error ?? denied.result?.isError).toBeTruthy();
    const ok = await rpc(writer, "tools/call", { name: "publish_price_list", arguments: { id: draft.json().id } });
    expect(ok.result.isError).toBeFalsy();
    expect(ok.result.structuredContent.status).toBe("published");
    const audit = await db.select().from(auditLog).where(eq(auditLog.entityId, draft.json().id));
    expect(audit.filter((a) => a.action === "price_list.publish")).toMatchObject([{ actorType: "token" }]);
    // the key holds pricing:publish, so it may also edit the now-live list (owner decision 2026-12-28); the proposer may not
    expect((await call("POST", "/v1/admin/catalog/prices-bulk", { priceListId: draft.json().id, items: [{ variantId, amountMinor: 1, currency: "EUR" }] }, proposer)).statusCode).toBe(403);
    const live = await call("POST", "/v1/admin/catalog/prices-bulk", { priceListId: draft.json().id, items: [{ variantId, amountMinor: 1, currency: "EUR" }] });
    expect(live.statusCode).toBe(200);
    const again = await rpc(writer, "tools/call", { name: "publish_price_list", arguments: { id: draft.json().id } });
    expect(again.result?.isError).toBeTruthy();
  });

  it("media upload accepts fields after the file", async () => {
    const fd = new FormData();
    fd.append("file", new Blob([new Uint8Array(await png(20, 20))], { type: "image/png" }), "a.png");
    fd.append("productId", productId);
    const res = new Response(fd);
    const r = await app.inject({ method: "POST", url: "/v1/admin/media", payload: Buffer.from(await res.arrayBuffer()), headers: { ...writer, "content-type": res.headers.get("content-type")! } });
    expect(r.statusCode).toBe(200);
    expect(r.json().productId).toBe(productId);
  });

  it("archives products out of the public catalog", async () => {
    const r = await call("DELETE", `/v1/admin/products/${productId}`);
    expect(r.json().status).toBe("archived");
    expect((await pub("country=US")).json().total).toBe(0);
    expect((await call("POST", `/v1/admin/products/${productId}/publish`)).statusCode).toBe(409);
    expect((await call("DELETE", `/v1/admin/categories/${categoryId}`)).statusCode).toBe(200);
  });
});
