import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, runMigrations } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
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


describe.skipIf(!(container ?? externalUrl))("occasions and content pages", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let writer: Record<string, string>;
  let reader: Record<string, string>;
  let productId: string;

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, headers = writer) =>
    app.inject({ method, url, payload: payload as object, headers });
  const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
  const browse = (kind: string, slug: string, qs = "country=US&locale=en") => app.inject({ url: `/v1/content/pages/${kind}/${slug}?${qs}` });

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", devMode: true, rateLimit: false });
    writer = await tokenHeaders(["content:read", "content:write", "catalog:read", "catalog:write", "pricing:propose", "pricing:publish"]);
    reader = await tokenHeaders(["content:read"]);
    const pl = await call("POST", "/v1/admin/price-lists", { name: "USD", currency: "USD" });
    const p = await call("POST", "/v1/admin/products", {
      slug: "dates",
      translations: [{ locale: "en", name: "Dates", approved: true }],
      countries: ["US"],
      variants: [{ sku: "DATE-1", name: { en: "1 kg" } }],
    });
    productId = p.json().id;
    await call("PUT", `/v1/admin/variants/${p.json().variants[0].id}/prices/${pl.json().id}`, { amountMinor: 700 });
    await call("POST", `/v1/admin/price-lists/${pl.json().id}/publish`);
    expect((await call("POST", `/v1/admin/products/${productId}/publish`)).statusCode).toBe(200);
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  it("enforces scopes and exposes MCP tools", async () => {
    expect((await app.inject({ url: "/v1/admin/content-pages" })).statusCode).toBe(401);
    expect((await call("GET", "/v1/admin/content-pages", undefined, reader)).statusCode).toBe(200);
    expect((await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "x", title: { en: "X" } }, reader)).statusCode).toBe(403);
    const principal = { type: "token", id: "x", email: null, roles: [], scopes: ["content:read", "content:write"] } as never;
    const names = toolList(routeImpls, principal).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["create_content_page", "update_content_page", "delete_content_page", "list_content_pages", "browse_content_page"]));
  });

  it("creates, validates, audits and de-duplicates", async () => {
    expect((await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "Bad Slug", title: { en: "X" } })).statusCode).toBe(400);
    expect((await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "empty", title: {} })).statusCode).toBe(400);
    expect((await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "bad-win", title: { en: "X" }, publishAt: iso(2000), unpublishAt: iso(1000) })).statusCode).toBe(400);
    const res = await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "about", title: { en: "About us" }, body: { en: "One.\n\nTwo." } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "draft", live: false, productIds: [] });
    expect((await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "about", title: { en: "dup" } })).statusCode).toBe(409);
    // same slug under another kind is fine
    expect((await call("POST", "/v1/admin/content-pages", { kind: "occasion", slug: "about", title: { en: "ok" } })).statusCode).toBe(200);
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, res.json().id));
    expect(audits.map((a) => a.action)).toContain("content_page.create");
    expect((await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "bad-prod", title: { en: "X" }, productIds: ["00000000-0000-4000-8000-000000000000"] })).statusCode).toBe(400);
  });

  it("drafts are hidden; publishing makes a page visible with localized text and products", async () => {
    const c = await call("POST", "/v1/admin/content-pages", {
      kind: "occasion",
      slug: "nowruz",
      title: { en: "Spring feast", sv: "Vårfest" },
      summary: { en: "Send spring." },
      body: { en: "Para one.\n\nPara two." },
      heroEmoji: "🌱",
      productIds: [productId],
      deadlineAt: iso(86_400_000),
    });
    const id = c.json().id;
    expect((await browse("occasion", "nowruz")).statusCode).toBe(404);
    const pub = await call("PATCH", `/v1/admin/content-pages/${id}`, { status: "published" });
    expect(pub.json().live).toBe(true);
    const page = (await browse("occasion", "nowruz")).json();
    expect(page).toMatchObject({ title: "Spring feast", heroEmoji: "🌱", body: ["Para one.", "Para two."] });
    expect(page.products.map((p: { slug: string }) => p.slug)).toEqual(["dates"]);
    expect((await browse("occasion", "nowruz", "country=US&locale=sv")).json().title).toBe("Vårfest");
    expect((await browse("occasion", "nowruz", "country=US&locale=fa")).json().title).toBe("Spring feast");
    const list = (await app.inject({ url: "/v1/content/pages?country=US&locale=en&kind=occasion" })).json();
    expect(list.pages.map((p: { slug: string }) => p.slug)).toContain("nowruz");
    // unpublish again
    await call("PATCH", `/v1/admin/content-pages/${id}`, { status: "draft" });
    expect((await browse("occasion", "nowruz")).statusCode).toBe(404);
  });

  it("scheduled publishing and expiry follow the clock", async () => {
    const c = await call("POST", "/v1/admin/content-pages", { kind: "occasion", slug: "yalda", title: { en: "Yalda" }, status: "published", publishAt: iso(60_000) });
    const id = c.json().id;
    expect(c.json().live).toBe(false);
    expect((await browse("occasion", "yalda")).statusCode).toBe(404);
    // the schedule arrives: move publishAt into the past
    await call("PATCH", `/v1/admin/content-pages/${id}`, { publishAt: iso(-60_000), unpublishAt: iso(60_000) });
    expect((await browse("occasion", "yalda")).statusCode).toBe(200);
    // ... and the end of the window passes
    await db.execute(sql.raw(`update content_pages set publish_at = now() - interval '2 hours', unpublish_at = now() - interval '1 hour' where id = '${id}'`));
    expect((await browse("occasion", "yalda")).statusCode).toBe(404);
    expect((await call("GET", `/v1/admin/content-pages/${id}`)).json().live).toBe(false);
  });

  it("restricts by country, orders products, hides unavailable products and deletes", async () => {
    const c = await call("POST", "/v1/admin/content-pages", { kind: "page", slug: "se-only", title: { en: "SE" }, status: "published", countryCodes: ["SE"], productIds: [productId] });
    expect((await browse("page", "se-only", "country=US&locale=en")).statusCode).toBe(404);
    // product is not available in SE, so the page renders without it
    const se = await browse("page", "se-only", "country=SE&locale=en");
    expect(se.statusCode).toBe(200);
    expect(se.json().products).toEqual([]);
    const del = await call("DELETE", `/v1/admin/content-pages/${c.json().id}`);
    expect(del.json()).toEqual({ id: c.json().id, deleted: true });
    expect((await call("GET", `/v1/admin/content-pages/${c.json().id}`)).statusCode).toBe(404);
  });
});
