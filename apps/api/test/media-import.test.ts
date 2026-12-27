import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, runMigrations } from "@snapremote/db";
import { desc, eq } from "drizzle-orm";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { assertFileParamsAreObjects, toolList } from "../src/mcp.js";
import { setBulkImportDeadlineMs } from "../src/routes/catalog.js";
import { routeImpls } from "../src/routes/index.js";
import { setSafeFetchTestOverrides } from "../src/safe-fetch.js";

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
process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "sr-import-"));

describe.skipIf(!(container ?? externalUrl))("import_media, import_media_bulk", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let writer: Record<string, string>;
  let readerOnly: Record<string, string>;
  let server: http.Server;
  let base: string;
  const prod: Record<string, string> = {};

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  const call = (url: string, payload: unknown, headers = writer) => app.inject({ method: "POST", url, payload: payload as object, headers });
  const png = (r: number) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r, g: 10, b: 10 } } }).png().toBuffer();

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", devMode: true, rateLimit: false });
    writer = await tokenHeaders(["catalog:read", "catalog:write", "media:write"]);
    readerOnly = await tokenHeaders(["catalog:read"]);
    server = http.createServer(async (req, res) => {
      const m = req.url?.match(/^\/img(\d+)\.png/);
      if (m) return void res.writeHead(200, { "content-type": "image/png" }).end(await png(Number(m[1])));
      if (req.url === "/text") return void res.writeHead(200).end("not an image");
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    setSafeFetchTestOverrides({ allowHttp: true, allowAnyPort: true, allowIps: ["127.0.0.1"] });
    for (const [slug, sku] of [["pa", "IMP-A"], ["pb", "IMP-B"]] as const) {
      const r = await call("/v1/admin/products", { slug, unit: "pcs", translations: [{ locale: "en", name: slug }], countries: ["US"], variants: [{ sku, name: { en: "x" } }] });
      expect(r.statusCode).toBe(200);
      prod[slug] = r.json().id;
    }
  }, 120_000);
  afterAll(async () => {
    setSafeFetchTestOverrides(undefined);
    server?.close();
    await app?.close();
    await close?.();
  });
  const photos = async (id: string) =>
    (await app.inject({ method: "GET", url: `/v1/admin/media?productId=${id}&limit=100`, headers: writer })).json().media.sort((a: { sort: number }, b: { sort: number }) => a.sort - b.sort) as { id: string; sort: number; alt: Record<string, string> }[];

  it("imports one image by URL, attaches by sku, audits, enforces scope", async () => {
    const r = await call("/v1/admin/media/import", { url: `${base}/img10.png?sig=abc`, sku: "IMP-A", alt: { en: "Front" } });
    expect(r.statusCode).toBe(200);
    expect(r.json().productId).toBe(prod.pa);
    expect(r.json().alt.en).toBe("Front");
    expect((await photos(prod.pa!)).length).toBe(1);
    expect((await db.select().from(auditLog).where(eq(auditLog.entityId, r.json().id))).map((a) => a.action)).toContain("media.import");
    expect((await call("/v1/admin/media/import", { url: `${base}/img10.png` }, readerOnly)).statusCode).toBe(403);
  });

  it("imports an attached ChatGPT file object, rejects bad input", async () => {
    const r = await call("/v1/admin/media/import", { image: { download_url: `${base}/img20.png`, file_id: "file_1", mime_type: "image/png" }, productId: prod.pa, position: 0 });
    expect(r.statusCode).toBe(200);
    const list = await photos(prod.pa!);
    expect(list.map((p) => p.id)[0]).toBe(r.json().id);
    expect(list.map((p) => p.sort)).toEqual([0, 1]);
    expect((await call("/v1/admin/media/import", { url: `${base}/text` })).statusCode).toBe(400);
    expect((await call("/v1/admin/media/import", { url: `${base}/img1.png`, image: { download_url: `${base}/img1.png`, file_id: "f" } })).statusCode).toBe(400);
    expect((await call("/v1/admin/media/import", { alt: {} })).statusCode).toBe(400);
    expect((await call("/v1/admin/media/import", { url: `${base}/img1.png`, sku: "NOPE" })).statusCode).toBe(404);
    const priv = await call("/v1/admin/media/import", { url: "https://10.0.0.1/x" });
    expect(priv.statusCode).toBe(400);
    expect(priv.json().code).toBe("url_not_allowed");
  });

  it("bulk: partial failure, append vs replace, 20-image cap", async () => {
    const before = await photos(prod.pa!);
    const res = await call("/v1/admin/media/import-bulk", {
      images: [{ download_url: `${base}/img30.png`, file_id: "f1" }],
      items: [
        { imageIndex: 0, productId: prod.pb },
        { url: `${base}/text`, productId: prod.pb },
        { url: `${base}/img31.png`, sku: "IMP-B" },
        { url: `${base}/img32.png`, sku: "MISSING" },
        { imageIndex: 5, productId: prod.pb },
      ],
    });
    expect(res.statusCode).toBe(200);
    const out = res.json().results as { index: number; ok: boolean; error?: { code: string } }[];
    expect(out.map((r) => r.ok)).toEqual([true, false, true, false, false]);
    expect(out[1]!.error!.code).toBe("invalid_image");
    expect(out[3]!.error!.code).toBe("not_found");
    expect((await photos(prod.pb!)).length).toBe(2);
    expect((await photos(prod.pa!)).length).toBe(before.length);

    const rep = await call("/v1/admin/media/import-bulk", {
      items: [
        { url: `${base}/img40.png`, productId: prod.pb, mode: "replace" },
        { url: `${base}/img41.png`, productId: prod.pb },
      ],
    });
    const ids = rep.json().results.map((r: { media: { id: string } }) => r.media.id);
    expect((await photos(prod.pb!)).map((p) => p.id)).toEqual(ids);
    // replaced photos are detached, not lost
    expect((await app.inject({ method: "GET", url: "/v1/admin/media?unattached=true&limit=200", headers: writer })).json().media.length).toBeGreaterThanOrEqual(2);

    const many = await call("/v1/admin/media/import-bulk", { items: Array.from({ length: 19 }, (_, i) => ({ url: `${base}/img${50 + i}.png`, productId: prod.pb })) });
    const codes = many.json().results.map((r: { ok: boolean; error?: { code: string } }) => (r.ok ? "ok" : r.error!.code));
    expect(codes.filter((c: string) => c === "ok").length).toBe(18);
    expect(codes.filter((c: string) => c === "too_many_images").length).toBe(1);
    expect((await photos(prod.pb!)).length).toBe(20);
    expect((await call("/v1/admin/media/import-bulk", { items: [] })).statusCode).toBe(400);
    expect((await call("/v1/admin/media/import-bulk", { items: [{ url: `${base}/img1.png` }] }, readerOnly)).statusCode).toBe(403);
  });

  it("bulk replace keeps photos when any item fails, reports detached ids, audits them", async () => {
    const before = (await photos(prod.pa!)).map((p) => p.id);
    expect(before.length).toBeGreaterThan(0);
    const bad = await call("/v1/admin/media/import-bulk", {
      items: [
        { url: `${base}/img60.png`, productId: prod.pa, mode: "replace" },
        { url: `${base}/text`, productId: prod.pa },
      ],
    });
    expect(bad.json().results.map((r: { ok: boolean; error?: { code: string } }) => r.error?.code)).toEqual(["replace_skipped", "invalid_image"]);
    expect(bad.json().products).toEqual([{ productId: prod.pa, replaced: false, detachedMediaIds: [] }]);
    expect((await photos(prod.pa!)).map((p) => p.id)).toEqual(before);

    const good = await call("/v1/admin/media/import-bulk", { items: [{ url: `${base}/img61.png`, productId: prod.pa, mode: "replace" }] });
    expect(good.json().products[0].replaced).toBe(true);
    expect([...good.json().products[0].detachedMediaIds].sort()).toEqual([...before].sort());
    const [aud] = await db.select().from(auditLog).where(eq(auditLog.action, "media.import_bulk")).orderBy(desc(auditLog.createdAt)).limit(1);
    expect((aud!.after as { detached: { mediaIds: string[] }[] }).detached[0]!.mediaIds.sort()).toEqual([...before].sort());
  });

  it("is idempotent per actor and key, and rejects a key reused with other input", async () => {
    const n = (await photos(prod.pa!)).length;
    const body = { url: `${base}/img70.png`, productId: prod.pa, idempotencyKey: "idem-key-0001" };
    const a = await call("/v1/admin/media/import", body);
    const b = await call("/v1/admin/media/import", body);
    expect(b.statusCode).toBe(200);
    expect(b.json().id).toBe(a.json().id);
    expect((await photos(prod.pa!)).length).toBe(n + 1);
    expect((await call("/v1/admin/media/import", { ...body, url: `${base}/img71.png` })).statusCode).toBe(409);
    const bulk = { items: [{ url: `${base}/img72.png`, productId: prod.pa }], idempotencyKey: "idem-key-0002" };
    const c = await call("/v1/admin/media/import-bulk", bulk);
    const d = await call("/v1/admin/media/import-bulk", bulk);
    expect(d.json().results[0].media.id).toBe(c.json().results[0].media.id);
    expect((await photos(prod.pa!)).length).toBe(n + 2);
  });

  it("keeps upstream status codes and times out the bulk prepare step", async () => {
    expect((await call("/v1/admin/media/import", { url: `${base}/missing.png` })).statusCode).toBe(502);
    setBulkImportDeadlineMs(0);
    try {
      const r = await call("/v1/admin/media/import-bulk", { items: [{ url: `${base}/img80.png` }, { url: `${base}/img81.png` }] });
      expect(r.json().results.map((x: { error: { code: string } }) => x.error.code)).toEqual(["fetch_timeout", "fetch_timeout"]);
    } finally {
      setBulkImportDeadlineMs(undefined);
    }
  });

  it("advertises fileParams and rejects bare file ids over MCP", () => {
    const principal = { type: "token", id: "x", email: null, roles: [], scopes: ["media:write"] } as never;
    const tools = toolList(routeImpls, principal) as unknown as { name: string; _meta?: Record<string, unknown>; inputSchema: { properties: Record<string, { required?: string[]; properties?: Record<string, unknown> }> } }[];
    const one = tools.find((t) => t.name === "import_media")!;
    expect(one._meta).toEqual({ "openai/fileParams": ["image"] });
    expect(Object.keys(one.inputSchema.properties.image!.properties!).sort()).toEqual(["download_url", "file_id", "file_name", "mime_type"]);
    expect(one.inputSchema.properties.image!.required!.sort()).toEqual(["download_url", "file_id"]);
    expect(tools.find((t) => t.name === "import_media_bulk")!._meta).toEqual({ "openai/fileParams": ["images"] });
    const impl = routeImpls.find((i) => i.name === "import_media")!;
    expect(() => assertFileParamsAreObjects(impl, { image: "file_abc" })).toThrow(/attach the file again or give a URL/);
    expect(() => assertFileParamsAreObjects(impl, { image: { download_url: "https://x", file_id: "f" } })).not.toThrow();
  });
});
