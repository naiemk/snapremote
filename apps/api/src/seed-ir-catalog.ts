import { randomUUID } from "node:crypto";
import { categories, media, priceLists, prices, productCountries, productTranslations, productVariants, products, type Db } from "@snapremote/db";
import { ART_VERSION, productArt } from "@snapremote/catalog-art";
import { and, eq, inArray, sql } from "drizzle-orm";
import sharp from "sharp";
import { IR_CATEGORIES, IR_OLD_REHOME, IR_PRODUCTS } from "./ir-catalog-data.js";
import { processImage, removeImageFiles } from "./media.js";

export { IR_CATEGORIES, IR_OLD_REHOME, IR_PRODUCTS };

// PLACEHOLDER prices: owner will replace (USD cents, in ir-catalog-data.ts)

/**
 * Iran grocery catalog: 14 global categories, ~117 Persian products with illustrations.
 * Idempotent and additive. Existing products keep their prices; the "Iran EUR" list is published only on a
 * fresh DB (no price list at all); otherwise it stays a draft, since publishing prices is a human decision. The four
 * old IR demo products are re-homed into the new categories instead of being duplicated.
 */
export async function seedIranCatalog(db: Db): Promise<{ products: number; images: number }> {
  let added = 0;
  await db.transaction(async (tx) => {
    const cats = new Map<string, string>();
    for (const c of IR_CATEGORIES) {
      const [ex] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.slug, c.slug)).limit(1);
      if (ex) {
        await tx.update(categories).set({ name: c.name, sort: c.sort, archivedAt: null }).where(eq(categories.id, ex.id));
        cats.set(c.slug, ex.id);
      } else {
        const [r] = await tx.insert(categories).values({ slug: c.slug, name: c.name, sort: c.sort }).returning({ id: categories.id });
        cats.set(c.slug, r!.id);
      }
    }
    let [pl] = await tx.select({ id: priceLists.id }).from(priceLists).where(eq(priceLists.name, "Iran EUR")).limit(1);
    // Publish only on a fresh DB: on an existing one the owner reviews and publishes the list.
    const freshDb = !pl && (await tx.select({ id: priceLists.id }).from(priceLists).limit(1)).length === 0;
    if (!pl) [pl] = await tx.insert(priceLists).values({ name: "Iran EUR", currency: "EUR", countryCode: "IR", status: "draft" }).returning({ id: priceLists.id });

    for (const sp of IR_PRODUCTS) {
      const catId = cats.get(IR_OLD_REHOME[sp.slug] ?? sp.cat)!;
      let [p] = await tx.select({ id: products.id }).from(products).where(eq(products.slug, sp.slug)).limit(1);
      const isNew = !p;
      if (p) {
        // Only the re-homed legacy demo products are touched; anything else already there is left alone.
        if (!(sp.slug in IR_OLD_REHOME)) continue;
        await tx.update(products).set({ categoryId: catId, essential: sp.essential, perishable: sp.perishable }).where(eq(products.id, p.id));
      } else {
        [p] = await tx.insert(products).values({ slug: sp.slug, categoryId: catId, status: "published", unit: sp.unit, essential: sp.essential, perishable: sp.perishable }).returning({ id: products.id });
        await tx.insert(productCountries).values({ productId: p!.id, countryCode: "IR", available: true });
        added++;
      }
      for (const [locale, t] of [["fa", sp.fa], ["en", sp.en]] as const) {
        await tx
          .insert(productTranslations)
          .values({ productId: p!.id, locale, name: t.name, description: t.description, approved: true })
          .onConflictDoUpdate({ target: [productTranslations.productId, productTranslations.locale], set: { name: t.name, description: t.description } });
      }
      for (const v of sp.variants) {
        const [ev] = await tx.select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.sku, v.sku)).limit(1);
        if (ev) continue;
        const [nv] = await tx.insert(productVariants).values({ productId: p!.id, sku: v.sku, name: { fa: v.fa, en: v.en }, weightG: v.weightG }).returning({ id: productVariants.id });
        await tx.insert(prices).values({ priceListId: pl!.id, variantId: nv!.id, amountMinor: BigInt(v.cents), currency: "EUR" });
      }
      void isNew;
    }
    if (freshDb) await tx.update(priceLists).set({ status: "published", publishedAt: new Date(), version: sql`${priceLists.version} + 1` }).where(eq(priceLists.id, pl!.id));
  });

  // Images are written outside the transaction (files + rows). A product gets a generated image when it has none, or when
  // its only images are seed-made ones from an older ART_VERSION. Any other image (staff or agent upload) is never touched.
  const bySlug = new Map(IR_PRODUCTS.map((p) => [p.slug, p]));
  const rows = await db
    .select({ id: products.id, slug: products.slug })
    .from(products)
    .innerJoin(productCountries, and(eq(productCountries.productId, products.id), eq(productCountries.countryCode, "IR")))
    .where(inArray(products.slug, [...bySlug.keys()]));
  let images = 0;
  for (const r of rows) {
    const sp = bySlug.get(r.slug)!;
    const have = await db.select({ id: media.id, alt: media.alt, createdBy: media.createdBy }).from(media).where(eq(media.productId, r.id));
    const seedMade = (m: (typeof have)[number]) => {
      if (m.createdBy !== null) return false;
      const alt = (m.alt ?? {}) as Record<string, unknown>;
      // ART_VERSION 1 rows carry no marker: recognise them by the exact alt the seed wrote.
      return typeof alt._art === "number" || (alt._art === undefined && alt.fa === sp.fa.name && alt.en === sp.en.name && Object.keys(alt).length === 2);
    };
    if (have.some((m) => !seedMade(m))) continue;
    if (have.some((m) => ((m.alt ?? {}) as Record<string, unknown>)._art === ART_VERSION)) continue;
    const png = await sharp(Buffer.from(productArt(sp.art))).resize(1280, 1280).png().toBuffer();
    const id = randomUUID();
    const img = await processImage(id, png);
    await db.transaction(async (tx) => {
      if (have.length) await tx.delete(media).where(inArray(media.id, have.map((m) => m.id)));
      await tx.insert(media).values({ id, path: `${id}/1280.webp`, mime: img.mime, width: img.width, height: img.height, variants: img.variants, alt: { fa: sp.fa.name, en: sp.en.name, _art: ART_VERSION }, productId: r.id, sort: 0, createdBy: null });
    });
    for (const m of have) await removeImageFiles(m.id);
    images++;
  }
  return { products: added, images };
}
