import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { ART_VERSION } from "@snapremote/catalog-art";
import { categories, createDb, media, priceLists, prices, productCountries, productVariants, products, runMigrations } from "@snapremote/db";
import { count, eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { IR_PRODUCTS, seedIranCatalog } from "../src/seed-ir-catalog.js";
import { seedDemoCatalog } from "../src/seed.js";

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "ir-uploads-"));
let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping ir catalog tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

describe.skipIf(!available)("iran catalog seed", () => {
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    ({ db, close } = createDb(url));
  });
  afterAll(async () => close?.());

  it("seeds once, adds images, and is a no-op the second time", async () => {
    await seedDemoCatalog(db);
    const first = await seedIranCatalog(db);
    // Not a fresh DB (the demo list exists), so the IR list stays a draft for the owner to publish.
    const [irList] = await db.select().from(priceLists).where(eq(priceLists.name, "Iran EUR"));
    expect(irList!.status).toBe("draft");
    await db.update(priceLists).set({ status: "published", publishedAt: new Date() }).where(eq(priceLists.id, irList!.id));
    expect(first.products).toBe(IR_PRODUCTS.length - 4);
    expect(first.images).toBe(IR_PRODUCTS.length);
    const slugs = ["bread", "staples", "legumes", "meat", "dairy", "fruit", "vegetables", "canned", "beverages", "nuts", "spices", "household", "personal-care", "senior-care"];
    const cats = await db.select({ slug: categories.slug }).from(categories);
    for (const s of slugs) expect(cats.map((c) => c.slug)).toContain(s);

    const ir = await db.select({ id: products.id, slug: products.slug }).from(products).innerJoin(productCountries, eq(productCountries.productId, products.id)).where(eq(productCountries.countryCode, "IR"));
    expect(ir).toHaveLength(IR_PRODUCTS.length);
    expect(new Set(ir.map((p) => p.slug)).size).toBe(ir.length);
    const [{ noPrice } = { noPrice: 0 }] = await db.execute<{ noPrice: number }>(sql`select count(*)::int as "noPrice" from product_variants v join product_countries pc on pc.product_id = v.product_id and pc.country_code = 'IR' left join prices p on p.variant_id = v.id where p.variant_id is null`).then((r) => r.rows ?? (r as unknown as { noPrice: number }[]));
    expect(noPrice).toBe(0);
    const [{ noMedia } = { noMedia: 0 }] = await db.execute<{ noMedia: number }>(sql`select count(*)::int as "noMedia" from products pr join product_countries pc on pc.product_id = pr.id and pc.country_code = 'IR' where not exists (select 1 from media m where m.product_id = pr.id)`).then((r) => r.rows ?? (r as unknown as { noMedia: number }[]));
    expect(noMedia).toBe(0);

    const snap = async () => [(await db.select({ n: count() }).from(products))[0]!.n, (await db.select({ n: count() }).from(productVariants))[0]!.n, (await db.select({ n: count() }).from(prices))[0]!.n, (await db.select({ n: count() }).from(media))[0]!.n, (await db.select({ n: count() }).from(categories))[0]!.n];
    const before = await snap();
    const second = await seedIranCatalog(db);
    expect(second).toEqual({ products: 0, images: 0 });
    expect(await snap()).toEqual(before);
    const [doogh] = await db.select({ c: categories.slug }).from(products).innerJoin(categories, eq(categories.id, products.categoryId)).where(eq(products.slug, "doogh"));
    expect(doogh!.c).toBe("dairy");

    // Art refresh: an untagged v1 image and an older-version image are regenerated; an uploaded photo is kept.
    const mediaOf = async (slug: string) => (await db.select({ id: media.id, alt: media.alt }).from(media).innerJoin(products, eq(products.id, media.productId)).where(eq(products.slug, slug)));
    const [legacy] = await mediaOf("sangak");
    const p0 = IR_PRODUCTS.find((p) => p.slug === "sangak")!;
    await db.update(media).set({ alt: { fa: p0.fa.name, en: p0.en.name } }).where(eq(media.id, legacy!.id));
    const [stale] = await mediaOf("lentils");
    await db.update(media).set({ alt: { fa: "x", en: "y", _art: 0 } }).where(eq(media.id, stale!.id));
    const [upload] = await mediaOf("apple");
    await db.update(media).set({ alt: { en: "Fresh apples" } }).where(eq(media.id, upload!.id));
    const third = await seedIranCatalog(db);
    expect(third).toEqual({ products: 0, images: 2 });
    for (const slug of ["sangak", "lentils"]) {
      const ms = await mediaOf(slug);
      expect(ms).toHaveLength(1);
      expect((ms[0]!.alt as { _art?: number })._art).toBe(ART_VERSION);
    }
    expect((await mediaOf("apple")).map((m) => m.id)).toEqual([upload!.id]);

    // The public listing serves the seeded images without the internal _art marker.
    const app = await buildApp({ db, logLevel: "silent", devMode: true, rateLimit: false });
    const res = await app.inject({ url: "/v1/catalog/products?country=IR&locale=fa&category=bread&limit=48" });
    await app.close();
    expect(res.statusCode).toBe(200);
    const list = res.json() as { products: { images: { alt: Record<string, string> }[] }[] };
    expect(list.products.length).toBeGreaterThan(0);
    expect(list.products[0]!.images[0]!.alt).toEqual(expect.objectContaining({ fa: expect.any(String) }));
    expect(list.products[0]!.images[0]!.alt).not.toHaveProperty("_art");
  }, 120_000);
});
