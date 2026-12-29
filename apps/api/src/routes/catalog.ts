import { currencyForCountry } from "@snapremote/money";
import {
  archiveProductRoute,
  archiveVariantRoute,
  createCategoryRoute,
  createPriceListRoute,
  createProductRoute,
  createVariantRoute,
  deleteCategoryRoute,
  deleteMediaRoute,
  editCatalogItemRoute,
  findProductsRoute,
  importMediaBulkRoute,
  importMediaRoute,
  getAdminProductRoute,
  listAdminProductsRoute,
  listCategoriesRoute,
  listMediaRoute,
  listPriceListsRoute,
  MAX_UPLOAD_BYTES,
  publicGetProductRoute,
  publicListCategoriesRoute,
  publicListProductsRoute,
  publishPriceListRoute,
  publishProductRoute,
  removeVariantPriceRoute,
  setPricesBulkRoute,
  setProductMediaRoute,
  setVariantPriceRoute,
  unpublishProductRoute,
  updateCategoryRoute,
  updateMediaRoute,
  updateProductRoute,
  updateVariantRoute,
  uploadMediaRoute,
  type AdminProduct,
  type FindProduct,
  type CatalogCategory,
  type Locale,
  type MediaImage,
  type PublicProduct,
  type Variant,
} from "@snapremote/schemas";
import {
  categories,
  idempotencyKeys,
  media,
  priceLists,
  prices,
  productCountries,
  productTranslations,
  productVariants,
  products,
} from "@snapremote/db";
import { createHash } from "node:crypto";
import { hiddenProductIds } from "../regions.js";
import { and, asc, count, desc, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { processImage, removeImageFiles, type ProcessedImage } from "../media.js";
import { assertScope, implement, type RouteImpl } from "../registry.js";
import { safeFetchImage } from "../safe-fetch.js";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];
type LocText = Partial<Record<Locale, string>>;
const LOCALES: Locale[] = ["en", "sv", "fa", "tr"];

// ---- helpers ----------------------------------------------------------------------------
function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}
/** Maps unique / foreign-key violations to 409 / 400 problems. */
async function guarded<T>(fn: () => Promise<T>, what: string): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const c = pgCode(err);
    if (c === "23505") throw new ApiError(409, "conflict", `${what} already exists`);
    if (c === "23503") throw new ApiError(400, "invalid_reference", `${what}: a referenced record does not exist`);
    throw err;
  }
}

const toCategory = (r: Row<typeof categories>): CatalogCategory => ({
  id: r.id,
  parentId: r.parentId,
  slug: r.slug,
  name: r.name as LocText,
  sort: r.sort,
  archived: r.archivedAt !== null,
});

function mediaImage(r: Row<typeof media>): MediaImage {
  const urls: Record<string, string> = {};
  for (const v of r.variants as { name: string }[]) urls[v.name] = `/v1/media/${r.id}/${v.name}`;
  // alt may carry internal markers (the IR seed's _art version): expose only locale strings.
  const raw = (r.alt ?? {}) as Record<string, unknown>;
  const alt: LocText = {};
  for (const l of LOCALES) if (typeof raw[l] === "string") alt[l] = raw[l];
  return { id: r.id, alt, sort: r.sort, urls };
}

interface Bundle {
  products: Row<typeof products>[];
  translations: Map<string, Row<typeof productTranslations>[]>;
  countries: Map<string, string[]>;
  variants: Map<string, Row<typeof productVariants>[]>;
  prices: Map<string, Row<typeof prices>[]>;
  lists: Map<string, Row<typeof priceLists>>;
  media: Map<string, Row<typeof media>[]>;
}

function group<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const a = m.get(k);
    if (a) a.push(r);
    else m.set(k, [r]);
  }
  return m;
}

/** Loads everything the DTOs need for the given product ids, in a handful of queries. */
async function loadBundle(db: DbExec, ids: string[]): Promise<Bundle> {
  if (ids.length === 0) {
    return { products: [], translations: new Map(), countries: new Map(), variants: new Map(), prices: new Map(), lists: new Map(), media: new Map() };
  }
  const ps = await db.select().from(products).where(inArray(products.id, ids));
  const order = new Map(ids.map((id, i) => [id, i]));
  ps.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const [trs, cs, vs, ms] = await Promise.all([
    db.select().from(productTranslations).where(inArray(productTranslations.productId, ids)),
    db.select().from(productCountries).where(and(inArray(productCountries.productId, ids), eq(productCountries.available, true))),
    db.select().from(productVariants).where(and(inArray(productVariants.productId, ids), isNull(productVariants.archivedAt))).orderBy(asc(productVariants.createdAt)),
    db.select().from(media).where(inArray(media.productId, ids)).orderBy(asc(media.sort), asc(media.createdAt)),
  ]);
  const vids = vs.map((v) => v.id);
  const prs = vids.length ? await db.select().from(prices).where(inArray(prices.variantId, vids)) : [];
  const lids = [...new Set(prs.map((p) => p.priceListId))];
  const ls = lids.length ? await db.select().from(priceLists).where(inArray(priceLists.id, lids)) : [];
  return {
    products: ps,
    translations: group(trs, (t) => t.productId),
    countries: new Map([...group(cs, (c) => c.productId)].map(([k, v]) => [k, v.map((c) => c.countryCode).sort()])),
    variants: group(vs, (v) => v.productId),
    prices: group(prs, (p) => p.variantId),
    lists: new Map(ls.map((l) => [l.id, l])),
    media: group(ms, (m) => m.productId!),
  };
}

function variantDto(b: Bundle, v: Row<typeof productVariants>): Variant {
  return {
    id: v.id,
    productId: v.productId,
    sku: v.sku,
    name: v.name as LocText,
    weightG: v.weightG,
    active: v.active,
    prices: (b.prices.get(v.id) ?? []).map((p) => ({ priceListId: p.priceListId, amountMinor: Number(p.amountMinor), compareAtMinor: p.compareAtMinor == null ? null : Number(p.compareAtMinor), currency: p.currency })),
  };
}

function adminDto(b: Bundle, p: Row<typeof products>): AdminProduct {
  return {
    id: p.id,
    slug: p.slug,
    categoryId: p.categoryId,
    status: p.status,
    unit: p.unit,
    perishable: p.perishable,
    essential: p.essential,
    restricted: p.restricted,
    version: p.version,
    translations: (b.translations.get(p.id) ?? [])
      .sort((x, y) => LOCALES.indexOf(x.locale as Locale) - LOCALES.indexOf(y.locale as Locale))
      .map((t) => ({ locale: t.locale as Locale, name: t.name, description: t.description, approved: t.approved })),
    countries: (b.countries.get(p.id) ?? []) as AdminProduct["countries"],
    variants: (b.variants.get(p.id) ?? []).map((v) => variantDto(b, v)),
    images: (b.media.get(p.id) ?? []).map(mediaImage),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

async function loadAdminProduct(db: DbExec, id: string): Promise<AdminProduct> {
  const b = await loadBundle(db, [id]);
  const p = b.products[0];
  if (!p) throw new ApiError(404, "not_found", "Product not found");
  return adminDto(b, p);
}

async function setCountries(db: DbExec, productId: string, codes: string[]) {
  await db.delete(productCountries).where(eq(productCountries.productId, productId));
  const unique = [...new Set(codes)];
  if (unique.length) await db.insert(productCountries).values(unique.map((countryCode) => ({ productId, countryCode, available: true })));
}

async function upsertTranslations(db: DbExec, productId: string, trs: { locale: Locale; name: string; description?: string | null; approved: boolean }[]) {
  for (const t of trs) {
    await db
      .insert(productTranslations)
      .values({ productId, locale: t.locale, name: t.name, description: t.description ?? null, approved: t.approved })
      .onConflictDoUpdate({
        target: [productTranslations.productId, productTranslations.locale],
        set: { name: t.name, description: t.description ?? null, approved: t.approved, updatedAt: new Date() },
      });
  }
}

async function loadVariant(db: DbExec, id: string): Promise<Variant> {
  const [v] = await db.select().from(productVariants).where(and(eq(productVariants.id, id), isNull(productVariants.archivedAt))).limit(1);
  if (!v) throw new ApiError(404, "not_found", "Variant not found");
  const prs = await db.select().from(prices).where(eq(prices.variantId, id));
  return variantDto({ prices: new Map([[id, prs]]) } as unknown as Bundle, v);
}

const bump = () => ({ updatedAt: new Date(), version: sql`${products.version} + 1` });

async function touchProduct(db: DbExec, id: string) {
  await db.update(products).set(bump()).where(eq(products.id, id));
}

/**
 * Locks the price list row for a price write. Drafts need only the route's scope (pricing:propose). A published list is what
 * the shop sells from right now, so editing it also needs pricing:publish: staff or an agent key the admin granted it
 * (owner decision 2026-12-28: the catalog manager's agent has full control of the catalog, live prices included).
 * Orders keep their own unit price, so a live edit never changes an existing order. Archived lists are frozen (409).
 */
async function editableListForUpdate(db: DbExec, id: string, principal: Principal | null): Promise<Row<typeof priceLists>> {
  const [list] = await db.select().from(priceLists).where(eq(priceLists.id, id)).limit(1).for("update");
  if (!list) throw new ApiError(404, "not_found", "Price list not found");
  assertListEditable(list, principal);
  return list;
}

function assertListEditable(list: Row<typeof priceLists>, principal: Principal | null): void {
  if (list.status === "archived") throw new ApiError(409, "price_list_not_draft", "Price list is archived");
  if (list.status !== "draft") assertScope(principal, "pricing:publish");
}

async function productIdOfVariant(db: DbExec, variantId: string): Promise<string> {
  const [v] = await db.select({ p: productVariants.productId }).from(productVariants).where(eq(productVariants.id, variantId)).limit(1);
  if (!v) throw new ApiError(404, "not_found", "Variant not found");
  return v.p;
}

const mediaDto = (r: Row<typeof media>) => ({ ...mediaImage(r), productId: r.productId });

// ---- public query helpers ----------------------------------------------------------------------
type Money = { amountMinor: number; currency: string };

/**
 * Published price lists usable for a country: the country's own lists first, then global ones; newest version first.
 * Only lists in the country's currency count (EUR), so a shopper never falls back to a legacy USD list.
 */
export async function pricingLists(db: DbExec, country: string) {
  const ls = await db
    .select()
    .from(priceLists)
    .where(and(eq(priceLists.status, "published"), eq(priceLists.currency, currencyForCountry(country)), or(eq(priceLists.countryCode, country), isNull(priceLists.countryCode))));
  return ls.sort((a, b) => Number(b.countryCode === country) - Number(a.countryCode === country) || b.version - a.version
      || (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0)
      || a.id.localeCompare(b.id));
}

function pickLocale(trs: Row<typeof productTranslations>[], locale: Locale): { t: Row<typeof productTranslations>; locale: Locale } | null {
  const ok = trs.filter((t) => t.approved);
  for (const l of [locale, "en" as const]) {
    const t = ok.find((x) => x.locale === l);
    if (t) return { t, locale: l };
  }
  const any = ok[0];
  return any ? { t: any, locale: any.locale as Locale } : null;
}

const pickName = (n: LocText, locale: Locale): string => n[locale] ?? n.en ?? Object.values(n)[0] ?? "";

export async function publicDtos(db: DbExec, ids: string[], country: string, locale: Locale): Promise<PublicProduct[]> {
  const b = await loadBundle(db, ids);
  const lists = await pricingLists(db, country);
  const cats = await db.select().from(categories).where(isNull(categories.archivedAt));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const out: PublicProduct[] = [];
  for (const p of b.products) {
    const picked = pickLocale(b.translations.get(p.id) ?? [], locale);
    if (!picked) continue;
    // One price list per product: the highest-priority list that prices any active variant.
    const active = (b.variants.get(p.id) ?? []).filter((v) => v.active);
    const list = lists.find((l) => active.some((v) => (b.prices.get(v.id) ?? []).some((x) => x.priceListId === l.id)));
    if (!list) continue;
    const variants = [];
    for (const v of active) {
      const pr = (b.prices.get(v.id) ?? []).find((x) => x.priceListId === list.id);
      if (!pr) continue;
      variants.push({
        id: v.id,
        sku: v.sku,
        name: pickName(v.name as LocText, locale) || null,
        weightG: v.weightG,
        price: { amountMinor: Number(pr.amountMinor), currency: pr.currency },
        compareAt: pr.compareAtMinor == null ? null : { amountMinor: Number(pr.compareAtMinor), currency: pr.currency },
      });
    }
    if (variants.length === 0) continue;
    const priceFrom = variants.map((v) => v.price).reduce<Money>((m, x) => (x.currency === m.currency && x.amountMinor < m.amountMinor ? x : m), variants[0]!.price);
    const cheapest = variants.find((v) => v.price === priceFrom);
    const pct = variants.reduce((m, v) => (v.compareAt ? Math.max(m, Math.round(((v.compareAt.amountMinor - v.price.amountMinor) * 100) / v.compareAt.amountMinor)) : m), 0);
    const cat = p.categoryId ? catById.get(p.categoryId) : undefined;
    out.push({
      id: p.id,
      slug: p.slug,
      name: picked.t.name,
      description: picked.t.description,
      locale: picked.locale,
      unit: p.unit,
      perishable: p.perishable,
      category: cat ? { id: cat.id, slug: cat.slug, name: pickName(cat.name as LocText, locale) } : null,
      images: (b.media.get(p.id) ?? []).map(mediaImage),
      variants,
      priceFrom,
      compareAtFrom: cheapest?.compareAt ?? null,
      discountPct: pct >= 1 ? Math.min(99, pct) : null,
    });
  }
  return out;
}

/** Visible = published, not archived, in an enabled country, available there, with an approved translation. */
export function visibleWhere(country: string, hiddenIds: string[] = []): SQL {
  return and(
    hiddenIds.length ? notInArray(products.id, hiddenIds) : undefined,
    eq(products.status, "published"),
    isNull(products.archivedAt),
    sql`exists (select 1 from countries c where c.code = ${country} and c.enabled)`,
    sql`exists (select 1 from product_countries pc where pc.product_id = ${products.id} and pc.country_code = ${country} and pc.available)`,
    sql`exists (select 1 from product_translations pt where pt.product_id = ${products.id} and pt.approved)`,
    sql`exists (select 1 from product_variants pv join prices pr on pr.variant_id = pv.id join price_lists pl on pl.id = pr.price_list_id
      where pv.product_id = ${products.id} and pv.active and pv.archived_at is null and pl.status = 'published' and (pl.country_code = ${country} or pl.country_code is null))`,
  )!;
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

// ---- publish checks ------------------------------------------------------------------------------
function publishProblems(p: AdminProduct): string[] {
  const out: string[] = [];
  if (!p.translations.some((t) => t.approved)) out.push("needs at least one approved translation");
  if (p.countries.length === 0) out.push("needs at least one available country");
  const active = p.variants.filter((v) => v.active);
  if (active.length === 0) out.push("needs at least one active variant");
  else if (!active.some((v) => v.prices.length > 0)) out.push("needs a price on at least one active variant");
  return out;
}

const auditProduct = (action: string) => ({
  action,
  entityType: "product",
  entityId: (_i: unknown, o: AdminProduct) => o.id,
  before: async ({ db, input }: { db: DbExec; input: { id: string } }) => loadAdminProduct(db, input.id).catch(() => null),
});

async function setStatus(db: DbExec, id: string, status: "published" | "draft") {
  await db.update(products).set({ status, ...bump() }).where(and(eq(products.id, id), isNull(products.archivedAt)));
}

export const uploadMediaImpl = implement(uploadMediaRoute, {
  tags: ["media"],
  bodyLimit: Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4096,
  // Decoding and resizing run before any DB transaction opens, so a slow image never holds a connection.
  prepare: async (input) => {
    const id = crypto.randomUUID();
    return { id, img: await processImage(id, Buffer.from(input.dataBase64, "base64")) };
  },
  discard: async (prepared) => removeImageFiles((prepared as { id: string }).id),
  handler: async ({ db, input, principal, prepared }) => {
    const { id, img } = prepared as { id: string; img: ProcessedImage };
    if (input.productId) {
      const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, input.productId)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Product not found");
    }
    let sort = 0;
    if (input.productId) {
      const [m] = await db.select({ s: sql<number>`coalesce(max(${media.sort}), -1) + 1` }).from(media).where(eq(media.productId, input.productId));
      sort = Number(m?.s ?? 0);
    }
    const [row] = await db
      .insert(media)
      .values({
        id,
        path: `${id}/1280.webp`,
        mime: img.mime,
        width: img.width,
        height: img.height,
        variants: img.variants,
        alt: input.alt,
        productId: input.productId ?? null,
        sort,
        createdBy: principal?.type === "staff" ? principal.id : null,
      })
      .returning();
    if (input.productId) await touchProduct(db, input.productId);
    return mediaDto(row!);
  },
  audit: { action: "media.upload", entityType: "media", entityId: (_i, o) => o.id },
});

// ---- import media from ChatGPT attachments or https URLs ---------------------------------------------------
const MAX_PRODUCT_IMAGES = 20;
const IMPORT_CONCURRENCY = 4;
const IMPORT_FETCH_TIMEOUT_MS = 15_000;
let bulkDeadlineMs = 120_000;
/** Test hook: shortens the overall deadline of the bulk prepare step. */
export const setBulkImportDeadlineMs = (ms: number | undefined): void => void (bulkDeadlineMs = ms ?? 120_000);
type ImportPrepared = { id: string; img: ProcessedImage };
type ImportTarget = { productId?: string | undefined; sku?: string | undefined; position?: number | undefined; alt: LocText };
type FetchResult = { ok: true; p: ImportPrepared } | { ok: false; error: { code: string; message: string }; api?: ApiError };
type Replay = { replay: unknown };

/** Downloads and decodes one image (no DB held open). Failures become a result, never a throw. */
async function fetchAndProcess(url: string, deadline?: number): Promise<FetchResult> {
  const id = crypto.randomUUID();
  const remaining = deadline === undefined ? IMPORT_FETCH_TIMEOUT_MS : Math.min(IMPORT_FETCH_TIMEOUT_MS, deadline - Date.now());
  if (remaining <= 0) return { ok: false, error: { code: "fetch_timeout", message: "The import ran out of time before this image was downloaded" } };
  try {
    return { ok: true, p: { id, img: await processImage(id, await safeFetchImage(url, { timeoutMs: remaining })) } };
  } catch (err) {
    if (err instanceof ApiError) return { ok: false, error: { code: err.code, message: err.message }, api: err };
    console.error("[media-import] unexpected failure", err instanceof Error ? err.message : "unknown");
    return { ok: false, error: { code: "internal_error", message: "Could not import the image" } };
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

// Idempotency: (scope, actor, key) -> stored result, in the shared idempotency_keys table (same idea as closePeriod's key column).
const IDEM_TTL_MS = 24 * 3600 * 1000;
const replayed = new WeakSet<object>();
// ChatGPT hands out a fresh signed download_url on each call, so files are hashed by file_id only; a retry then replays.
const fileKey = (f: unknown) => (f && typeof f === "object" && "file_id" in f ? { file_id: (f as { file_id: unknown }).file_id } : f);
const idemHash = (input: unknown) => {
  const i = input as { image?: unknown; images?: unknown[] };
  const norm = { ...(input as object), idempotencyKey: undefined, image: i.image === undefined ? undefined : fileKey(i.image), images: i.images?.map(fileKey) };
  return createHash("sha256").update(JSON.stringify(norm)).digest("hex");
};
const idemActor = (principal: { id: string } | null) => principal?.id ?? "anon";

async function loadStored(db: DbExec, scope: string, principal: { id: string } | null, input: { idempotencyKey?: string | undefined }): Promise<object | undefined> {
  if (!input.idempotencyKey) return undefined;
  const [row] = await db
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.principalId, idemActor(principal)), eq(idempotencyKeys.key, input.idempotencyKey)))
    .limit(1);
  if (!row || row.expiresAt.getTime() < Date.now() || row.response === null) return undefined;
  if (row.requestHash !== idemHash(input)) throw new ApiError(409, "idempotency_conflict", "This idempotencyKey was already used with different input");
  const out = row.response as object;
  replayed.add(out);
  return out;
}

/** Inside the transaction: serialises same-key requests, then returns the stored result if a concurrent one finished first. */
async function lockAndLoadStored(db: DbExec, scope: string, principal: { id: string } | null, input: { idempotencyKey?: string | undefined }) {
  if (!input.idempotencyKey) return undefined;
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`${scope}:${idemActor(principal)}:${input.idempotencyKey}`}))`);
  await db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.principalId, idemActor(principal)), eq(idempotencyKeys.key, input.idempotencyKey), sql`${idempotencyKeys.expiresAt} < now()`));
  return loadStored(db, scope, principal, input);
}

async function storeResult(db: DbExec, scope: string, principal: { id: string } | null, input: { idempotencyKey?: string | undefined }, out: unknown) {
  if (!input.idempotencyKey) return;
  await db
    .insert(idempotencyKeys)
    .values({ scope, principalId: idemActor(principal), key: input.idempotencyKey, requestHash: idemHash(input), statusCode: 200, response: out, expiresAt: new Date(Date.now() + IDEM_TTL_MS) })
    .onConflictDoNothing();
}

async function resolveImportProduct(db: DbExec, t: ImportTarget): Promise<string | null> {
  if (t.productId) {
    const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, t.productId)).limit(1);
    if (!p) throw new ApiError(404, "not_found", "Product not found");
    return p.id;
  }
  if (t.sku) {
    const [v] = await db.select({ p: productVariants.productId }).from(productVariants).where(eq(productVariants.sku, t.sku)).limit(1);
    if (!v) throw new ApiError(404, "not_found", `No variant with SKU ${t.sku}`);
    return v.p;
  }
  return null;
}

/** Serialises photo changes of one product (held until the transaction ends), so the 20-photo cap cannot be raced. */
const lockProduct = (db: DbExec, productId: string) => db.select({ id: products.id }).from(products).where(eq(products.id, productId)).for("update");

/** Detaches all of a product's photos, returning the ids that were detached. */
async function detachProductMedia(db: DbExec, productId: string): Promise<string[]> {
  await lockProduct(db, productId);
  const ids = (await db.select({ id: media.id }).from(media).where(eq(media.productId, productId))).map((r) => r.id);
  if (ids.length) await db.update(media).set({ productId: null, sort: 0 }).where(inArray(media.id, ids));
  return ids;
}

/** Inserts one processed image and (optionally) attaches it to a product. */
async function attachImported(db: DbExec, principal: { type: string; id: string } | null, prep: ImportPrepared, t: ImportTarget, productId: string | null) {
  let sort = 0;
  let order: string[] = [];
  if (productId) {
    await lockProduct(db, productId);
    const existing = await db.select({ id: media.id }).from(media).where(eq(media.productId, productId)).orderBy(asc(media.sort), asc(media.createdAt));
    if (existing.length >= MAX_PRODUCT_IMAGES) throw new ApiError(409, "too_many_images", `A product holds at most ${MAX_PRODUCT_IMAGES} photos`);
    order = existing.map((e) => e.id);
    sort = t.position === undefined ? order.length : Math.min(t.position, order.length);
  }
  const [row] = await db
    .insert(media)
    .values({
      id: prep.id,
      path: `${prep.id}/1280.webp`,
      mime: prep.img.mime,
      width: prep.img.width,
      height: prep.img.height,
      variants: prep.img.variants,
      alt: t.alt,
      productId,
      sort,
      createdBy: principal?.type === "staff" ? principal.id : null,
    })
    .returning();
  if (productId) {
    order.splice(sort, 0, prep.id);
    // Renumber only when the new photo is not last (append is just max+1).
    if (sort < order.length - 1) for (const [i, id] of order.entries()) await db.update(media).set({ sort: i }).where(eq(media.id, id));
    await touchProduct(db, productId);
  }
  const [fresh] = await db.select().from(media).where(eq(media.id, row!.id)).limit(1);
  return mediaDto(fresh!);
}

export const importMediaImpl = implement(importMediaRoute, {
  tags: ["media"],
  prepare: async (input, env) => {
    const stored = await loadStored(env.db, "import_media", env.principal, input);
    if (stored) return { replay: stored } satisfies Replay;
    const r = await fetchAndProcess((input.image?.download_url ?? input.url)!);
    if (!r.ok) throw r.api ?? new ApiError(500, r.error.code, r.error.message);
    return r.p;
  },
  discard: async (prepared) => {
    if (!("replay" in (prepared as object))) await removeImageFiles((prepared as ImportPrepared).id);
  },
  handler: async ({ db, input, principal, prepared }) => {
    const stored = await lockAndLoadStored(db, "import_media", principal, input);
    if (stored || "replay" in (prepared as object)) {
      if (!("replay" in (prepared as object))) await removeImageFiles((prepared as ImportPrepared).id);
      return (stored ?? (prepared as Replay).replay) as never;
    }
    const productId = await resolveImportProduct(db, input);
    const out = await attachImported(db, principal, prepared as ImportPrepared, input, productId);
    await storeResult(db, "import_media", principal, input, out);
    return out;
  },
  audit: { action: "media.import", entityType: "media", entityId: (_i, o) => o.id, skip: (_b, o) => replayed.has(o as object) },
});

type BulkResult = { index: number; ok: boolean; media?: ReturnType<typeof mediaDto>; productId?: string | null; error?: { code: string; message: string } };
type BulkProduct = { productId: string; replaced: boolean; detachedMediaIds: string[] };
type BulkOut = { results: BulkResult[]; products: BulkProduct[] };
type BulkPrepared = FetchResult[] | Replay;

export const importMediaBulkImpl = implement(importMediaBulkRoute, {
  tags: ["media"],
  prepare: async (input, env): Promise<BulkPrepared> => {
    const stored = await loadStored(env.db, "import_media_bulk", env.principal, input);
    if (stored) return { replay: stored };
    const files = input.images ?? [];
    const deadline = Date.now() + bulkDeadlineMs;
    return mapLimit(input.items, IMPORT_CONCURRENCY, async (item): Promise<FetchResult> => {
      const url = item.url ?? (item.imageIndex !== undefined ? files[item.imageIndex]?.download_url : undefined);
      if (!url) return { ok: false, error: { code: "invalid_item", message: `imageIndex ${item.imageIndex} has no attached file` } };
      return fetchAndProcess(url, deadline);
    });
  },
  discard: async (prepared) => {
    if (!Array.isArray(prepared)) return;
    for (const r of prepared as FetchResult[]) if (r.ok) await removeImageFiles(r.p.id);
  },
  handler: async ({ db, input, principal, prepared }) => {
    const stored = await lockAndLoadStored(db, "import_media_bulk", principal, input);
    const files = prepared as BulkPrepared;
    if (stored || !Array.isArray(files)) {
      if (Array.isArray(files)) for (const r of files) if (r.ok) await removeImageFiles(r.p.id);
      return (stored ?? (files as Replay).replay) as never;
    }
    const fetched = files;
    const results: BulkResult[] = [];
    // Resolve every product first so replace applies to the whole product, whatever the item order.
    const targets = new Map<number, string | null | ApiError>();
    const itemsOf = new Map<string, number[]>();
    const replacing = new Set<string>();
    for (const [i, item] of input.items.entries()) {
      try {
        const pid = await resolveImportProduct(db, item);
        targets.set(i, pid);
        if (pid) {
          itemsOf.set(pid, [...(itemsOf.get(pid) ?? []), i]);
          if (item.mode === "replace") replacing.add(pid);
        }
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        targets.set(i, err);
      }
    }
    // Lock every target product up front in id order, so two concurrent bulk calls cannot deadlock.
    for (const pid of [...itemsOf.keys()].sort()) await lockProduct(db, pid);
    // A product's photos are replaced only when every one of its items downloaded; otherwise they are left alone.
    const canReplace = new Set([...replacing].filter((pid) => itemsOf.get(pid)!.every((i) => fetched[i]!.ok)));
    const productsOut = new Map<string, BulkProduct>([...replacing].map((pid) => [pid, { productId: pid, replaced: false, detachedMediaIds: [] }]));
    for (const [i, item] of input.items.entries()) {
      const f = fetched[i]!;
      const t = targets.get(i)!;
      if (!f.ok) {
        results.push({ index: i, ok: false, error: f.error });
        continue;
      }
      if (t instanceof ApiError) {
        await removeImageFiles(f.p.id);
        results.push({ index: i, ok: false, error: { code: t.code, message: t.message } });
        continue;
      }
      if (t && replacing.has(t) && !canReplace.has(t)) {
        await removeImageFiles(f.p.id);
        results.push({ index: i, ok: false, error: { code: "replace_skipped", message: "Skipped: another image for this product failed, so its existing photos were kept" } });
        continue;
      }
      try {
        const rec = t ? productsOut.get(t) : undefined;
        if (rec && !rec.replaced) {
          rec.detachedMediaIds = await detachProductMedia(db, t!);
          rec.replaced = true;
        }
        const m = await attachImported(db, principal, f.p, item, t);
        results.push({ index: i, ok: true, media: m, productId: m.productId });
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        await removeImageFiles(f.p.id);
        results.push({ index: i, ok: false, error: { code: err.code, message: err.message } });
      }
    }
    const out: BulkOut = { results, products: [...productsOut.values()] };
    await storeResult(db, "import_media_bulk", principal, input, out);
    return out;
  },
  audit: {
    action: "media.import_bulk",
    entityType: "media",
    entityId: () => null,
    skip: (_b, o) => replayed.has(o as object),
    after: (o) => ({
      imported: o.results.filter((r) => r.ok).map((r) => r.media!.id),
      failed: o.results.filter((r) => !r.ok).map((r) => ({ index: r.index, code: r.error?.code })),
      detached: o.products.filter((p) => p.replaced).map((p) => ({ productId: p.productId, mediaIds: p.detachedMediaIds })),
    }),
  },
});

// ---- agent tools: find / edit by name, bulk prices -----------------------------------------------------
/** Lower-cases and turns the Persian half-space (ZWNJ) into a plain space, so "چرخ کرده" finds "چرخ‌کرده". */
const normText = (t: string) => t.replace(/\u200c/g, " ").toLowerCase();
const normCol = (col: SQL | unknown) => sql`lower(translate(${col}, ${"\u200c"}, ' '))`;
const locValues = (o: unknown): string[] => Object.values((o ?? {}) as Record<string, string>).filter((x) => typeof x === "string");

async function findShapes(db: DbExec, ids: string[], country: string | undefined): Promise<FindProduct[]> {
  const b = await loadBundle(db, ids);
  const lists = await pricingLists(db, country ?? "");
  const cats = await db.select({ id: categories.id, slug: categories.slug }).from(categories);
  const slugOf = new Map(cats.map((c) => [c.id, c.slug]));
  return b.products.map((p) => {
    const vs = b.variants.get(p.id) ?? [];
    // Same rule as the shop: the best-ranked list that prices any active variant of the product.
    const list = lists.find((l) => vs.some((v) => v.active && (b.prices.get(v.id) ?? []).some((x) => x.priceListId === l.id)));
    return {
      id: p.id,
      slug: p.slug,
      status: p.status,
      category: p.categoryId ? (slugOf.get(p.categoryId) ?? null) : null,
      name: Object.fromEntries((b.translations.get(p.id) ?? []).map((t) => [t.locale, t.name])) as LocText,
      unit: p.unit,
      variants: vs.map((v) => {
        const pr = list ? (b.prices.get(v.id) ?? []).find((x) => x.priceListId === list.id) : undefined;
        return {
          id: v.id,
          sku: v.sku,
          label: v.name as LocText,
          weightGrams: v.weightG,
          price: pr ? { priceListId: pr.priceListId, amountMinor: Number(pr.amountMinor), currency: pr.currency } : null,
        };
      }),
    };
  });
}

async function resolveEditTarget(db: DbExec, input: { id?: string | undefined; slug?: string | undefined; name?: string | undefined }): Promise<string> {
  const live = sql`${products.status} <> 'archived'`;
  if (input.id !== undefined) {
    const [r] = await db.select({ id: products.id }).from(products).where(and(eq(products.id, input.id), live)).limit(1);
    if (!r) throw new ApiError(404, "not_found", "Product not found");
    return r.id;
  }
  if (input.slug !== undefined) {
    const [r] = await db.select({ id: products.id }).from(products).where(and(eq(products.slug, input.slug), live)).limit(1);
    if (!r) throw new ApiError(404, "not_found", "Product not found");
    return r.id;
  }
  const n = normText(input.name!);
  const rows = await db
    .select({ id: products.id, slug: products.slug })
    .from(products)
    .where(and(live, sql`exists (select 1 from product_translations pt where pt.product_id = ${products.id} and ${normCol(sql`pt.name`)} = ${n})`))
    .groupBy(products.id, products.slug);
  if (rows.length === 0) throw new ApiError(404, "not_found", `No product named "${input.name}"`);
  if (rows.length > 1) throw new ApiError(409, "ambiguous_name", `More than one product is named "${input.name}": ${rows.map((r) => r.slug).join(", ")}. Use id or slug.`);
  return rows[0]!.id;
}

/**
 * Resolves the list to edit. `priceListId` is exact. `country` with target "draft" (default) resolves the newest DRAFT list of exactly
 * that country (global drafts are never picked: they would not be what the country's shop reads). Target "live", and any dry run,
 * resolve the published list the shop uses for the country; a live write must hit the country's own list, never a global one that
 * other countries share (owner decision 2026-12-28, review of #101).
 */
async function resolvePriceList(db: DbExec, input: { priceListId?: string | undefined; country?: string | undefined; target?: "draft" | "live" | undefined; dryRun?: boolean | undefined }) {
  let id: string;
  if (input.priceListId) id = input.priceListId;
  else if (input.dryRun || input.target === "live") {
    const [l] = await pricingLists(db, input.country!);
    if (!l) throw new ApiError(404, "not_found", `No published price list for ${input.country}`);
    if (!input.dryRun && l.countryCode !== input.country) {
      throw new ApiError(409, "global_price_list", `${input.country} is priced by the global list "${l.name}" (${l.id}), which other countries share. Pass priceListId to edit it on purpose.`);
    }
    id = l.id;
  } else {
    const [l] = await db
      .select()
      .from(priceLists)
      .where(and(eq(priceLists.status, "draft"), eq(priceLists.countryCode, input.country!)))
      .orderBy(desc(priceLists.createdAt), asc(priceLists.id))
      .limit(1);
    if (!l) throw new ApiError(404, "not_found", `No draft price list for ${input.country}. To change the live prices shoppers see, pass target:"live" (needs pricing:publish). To stage changes, call create_price_list (with copyFromPriceListId) first.`);
    id = l.id;
  }
  // Lock the list so concurrent bulk edits serialize.
  const [l] = await db.select().from(priceLists).where(eq(priceLists.id, id)).limit(1).for("update");
  if (!l) throw new ApiError(404, "not_found", "Price list not found");
  return l;
}

type BulkItem = { variantId?: string | undefined; sku?: string | undefined; productSlug?: string | undefined; variantLabel?: string | undefined; amountMinor: number; currency: string };
type VariantRow = Row<typeof productVariants>;

/** Resolves every item to a variant, or an error string. Nothing is written. */
async function resolveBulkItems(db: DbExec, items: BulkItem[]): Promise<{ v: VariantRow | null; error?: string }[]> {
  const ids = [...new Set(items.flatMap((i) => (i.variantId ? [i.variantId] : [])))];
  const skus = [...new Set(items.flatMap((i) => (i.sku ? [i.sku] : [])))];
  const slugs = [...new Set(items.flatMap((i) => (i.productSlug ? [i.productSlug] : [])))];
  const live = and(isNull(productVariants.archivedAt), eq(productVariants.active, true))!;
  const liveProduct = sql`${products.status} <> 'archived'`;
  const byId = new Map<string, VariantRow>();
  const bySku = new Map<string, VariantRow>();
  const bySlug = new Map<string, VariantRow[]>();
  if (ids.length) {
    const rows = await db.select({ v: productVariants }).from(productVariants).innerJoin(products, eq(products.id, productVariants.productId)).where(and(inArray(productVariants.id, ids), live, liveProduct));
    for (const r of rows) byId.set(r.v.id, r.v);
  }
  if (skus.length) {
    const rows = await db.select({ v: productVariants }).from(productVariants).innerJoin(products, eq(products.id, productVariants.productId)).where(and(inArray(productVariants.sku, skus), live, liveProduct));
    for (const r of rows) bySku.set(r.v.sku, r.v);
  }
  if (slugs.length) {
    const rows = await db
      .select({ v: productVariants, slug: products.slug })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(inArray(products.slug, slugs), live, liveProduct))
      .orderBy(asc(productVariants.createdAt));
    for (const r of rows) bySlug.set(r.slug, [...(bySlug.get(r.slug) ?? []), r.v]);
  }
  return items.map((i) => {
    if (i.variantId) {
      const v = byId.get(i.variantId);
      return v ? { v } : { v: null, error: "variant not found" };
    }
    if (i.sku) {
      const v = bySku.get(i.sku);
      return v ? { v } : { v: null, error: `no variant with SKU ${i.sku}` };
    }
    const vs = bySlug.get(i.productSlug!) ?? [];
    if (vs.length === 0) return { v: null, error: `no product (or no variants) for slug ${i.productSlug}` };
    if (i.variantLabel === undefined) {
      return vs.length === 1 ? { v: vs[0]! } : { v: null, error: `product ${i.productSlug} has ${vs.length} variants: variantLabel is required` };
    }
    const want = normText(i.variantLabel);
    const hit = vs.filter((v) => locValues(v.name).some((l) => normText(l) === want));
    if (hit.length === 1) return { v: hit[0]! };
    return { v: null, error: hit.length === 0 ? `no variant of ${i.productSlug} labelled "${i.variantLabel}"` : `label "${i.variantLabel}" matches ${hit.length} variants of ${i.productSlug}` };
  });
}

/** Edit results that changed nothing: no version bump and no audit row. */
const unchangedEdits = new WeakSet<object>();

export const catalogRouteImpls: RouteImpl[] = [
  // ---- agent tools
  implement(findProductsRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const n = like(normText(input.q));
      const conds: SQL[] = [
        sql`${products.status} <> 'archived'`,
        sql`(${normCol(products.slug)} like ${n}
          or exists (select 1 from product_translations pt where pt.product_id = ${products.id} and ${normCol(sql`pt.name`)} like ${n})
          or exists (select 1 from product_variants pv where pv.product_id = ${products.id} and pv.archived_at is null and (
            ${normCol(sql`pv.sku`)} like ${n}
            or exists (select 1 from jsonb_each_text(pv.name) l where ${normCol(sql`l.value`)} like ${n}))))`,
      ];
      if (input.category) conds.push(sql`${products.categoryId} in (select id from categories where slug = ${input.category})`);
      const rows = await db.select({ id: products.id }).from(products).where(and(...conds)).orderBy(asc(products.slug)).limit(input.limit);
      return { products: await findShapes(db, rows.map((r) => r.id), input.country) };
    },
  }),
  implement(editCatalogItemRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const productId = await resolveEditTarget(db, input);
      const { patch } = input;
      const [p] = await db.select().from(products).where(eq(products.id, productId)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Product not found");
      let changed = false;
      if (patch.unit !== undefined && patch.unit !== p.unit) {
        await db.update(products).set({ unit: patch.unit }).where(eq(products.id, productId));
        changed = true;
      }
      if (patch.name || patch.description) {
        const existing = await db.select().from(productTranslations).where(eq(productTranslations.productId, productId));
        const byLocale = new Map(existing.map((t) => [t.locale, t]));
        const locales = new Set([...Object.keys(patch.name ?? {}), ...Object.keys(patch.description ?? {})] as Locale[]);
        for (const locale of locales) {
          const cur = byLocale.get(locale);
          const name = patch.name?.[locale] ?? cur?.name;
          if (!name) throw new ApiError(422, "name_required", `A ${locale} description needs a ${locale} name`);
          const description = patch.description?.[locale] ?? cur?.description ?? null;
          if (cur && cur.name === name && (cur.description ?? null) === description) continue;
          // Existing rows keep their approval; new locales are approved, as create_product does by default.
          await upsertTranslations(db, productId, [{ locale, name, description, approved: cur ? cur.approved : true }]);
          changed = true;
        }
      }
      const vs = await db.select().from(productVariants).where(and(eq(productVariants.productId, productId), isNull(productVariants.archivedAt)));
      for (const e of patch.variants ?? []) {
        const hits = vs.filter((v) =>
          e.id !== undefined ? v.id === e.id : e.currentSku !== undefined ? v.sku === e.currentSku : locValues(v.name).some((l) => normText(l) === normText(e.currentLabel!)),
        );
        const what = e.id ?? e.currentSku ?? e.currentLabel;
        if (hits.length === 0) throw new ApiError(404, "variant_not_found", `No variant matching "${what}" on this product`);
        if (hits.length > 1) throw new ApiError(409, "ambiguous_variant", `More than one variant matches "${what}"; use id or currentSku`);
        const v = hits[0]!;
        const set: Partial<typeof productVariants.$inferInsert> = {};
        if (e.label) {
          const name = { ...(v.name as LocText), ...e.label };
          if (JSON.stringify(name) !== JSON.stringify(v.name)) set.name = name;
        }
        if (e.weightGrams !== undefined && e.weightGrams !== v.weightG) set.weightG = e.weightGrams;
        if (e.sku !== undefined && e.sku !== v.sku) set.sku = e.sku;
        if (Object.keys(set).length === 0) continue;
        set.updatedAt = new Date();
        await guarded(() => db.update(productVariants).set(set).where(eq(productVariants.id, v.id)), "SKU");
        changed = true;
      }
      for (const a of patch.addVariants ?? []) {
        // Idempotent: a live variant that already has one of these labels (any locale) is skipped.
        const labels = locValues(a.label).map(normText);
        const fresh = await db.select().from(productVariants).where(and(eq(productVariants.productId, productId), isNull(productVariants.archivedAt)));
        if (fresh.some((v) => locValues(v.name).some((l) => labels.includes(normText(l))))) {
          continue;
        }
        const sku = a.sku ?? `${p.slug}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase().slice(0, 64);
        await guarded(() => db.insert(productVariants).values({ productId, sku, name: a.label, weightG: a.weightGrams ?? null, active: true }), "SKU");
        changed = true;
      }
      if (changed) await touchProduct(db, productId);
      const out = (await findShapes(db, [productId], undefined))[0]!;
      if (!changed) unchangedEdits.add(out);
      return out;
    },
    audit: {
      action: "catalog.edit_item",
      entityType: "product",
      entityId: (_i, o) => o.id,
      skip: (_b, o) => unchangedEdits.has(o),
      before: async ({ db, input }) => (await findShapes(db, [await resolveEditTarget(db, input)], undefined))[0],
    },
  }),
  implement(setPricesBulkRoute, {
    tags: ["catalog"],
    handler: async ({ db, input, principal }) => {
      const list = await resolvePriceList(db, input);
      if (!input.dryRun) assertListEditable(list, principal);
      const bad = input.items.findIndex((i) => i.currency !== list.currency);
      if (bad >= 0) throw new ApiError(422, "currency_mismatch", `Item ${bad} is in ${input.items[bad]!.currency} but the price list is ${list.currency}`);
      const resolved = await resolveBulkItems(db, input.items);
      const seen = new Set<string>();
      const errors = resolved.map((r) => {
        if (!r.v) return r.error!;
        if (seen.has(r.v.id)) return "duplicate: this variant appears more than once";
        seen.add(r.v.id);
        return undefined;
      });
      const vids = resolved.flatMap((r) => (r.v ? [r.v.id] : []));
      const old = new Map<string, Row<typeof prices>>();
      if (vids.length) for (const pr of await db.select().from(prices).where(and(eq(prices.priceListId, list.id), inArray(prices.variantId, vids)))) old.set(pr.variantId, pr);
      const results = input.items.map((it, index) => {
        const v = resolved[index]!.v;
        const o = v ? old.get(v.id) : undefined;
        const oldAmountMinor = o ? Number(o.amountMinor) : null;
        const err = errors[index];
        // A compare-at ("was") price must stay above the price; it is dropped when the new price reaches it.
        const compareAtDropped = !err && o?.compareAtMinor != null && o.compareAtMinor <= BigInt(it.amountMinor);
        return {
          index,
          variantId: v?.id ?? null,
          sku: v?.sku ?? null,
          oldAmountMinor,
          newAmountMinor: it.amountMinor,
          status: (err ? "error" : oldAmountMinor === it.amountMinor ? "unchanged" : "ok") as "ok" | "unchanged" | "error",
          ...(err ? { error: err } : {}),
          ...(compareAtDropped ? { compareAtDropped: true } : {}),
        };
      });
      const base = { dryRun: input.dryRun, priceListId: list.id, currency: list.currency };
      if (input.dryRun || errors.some(Boolean)) return { applied: 0, ...base, results };
      const touched = new Set<string>();
      for (const r of results) {
        if (r.status !== "ok") continue;
        const amount = BigInt(r.newAmountMinor);
        const o = old.get(r.variantId!);
        const compareAt = o?.compareAtMinor != null && o.compareAtMinor > amount ? o.compareAtMinor : null;
        await db
          .insert(prices)
          .values({ priceListId: list.id, variantId: r.variantId!, amountMinor: amount, compareAtMinor: compareAt, currency: list.currency })
          .onConflictDoUpdate({ target: [prices.priceListId, prices.variantId], set: { amountMinor: amount, compareAtMinor: compareAt, currency: list.currency } });
        touched.add(resolved[r.index]!.v!.productId);
      }
      for (const pid of touched) await touchProduct(db, pid);
      return { applied: results.filter((r) => r.status === "ok").length, ...base, results };
    },
    audit: {
      action: "price.bulk_set",
      entityType: "price_list",
      entityId: (_i, o) => o.priceListId,
      skip: (_b, o) => o.applied === 0,
      after: (o) => ({ count: o.applied, currency: o.currency, changes: o.results.filter((r) => r.status === "ok").map((r) => ({ variantId: r.variantId, sku: r.sku, old: r.oldAmountMinor, new: r.newAmountMinor, ...(r.compareAtDropped ? { compareAtDropped: true } : {}) })) }),
    },
  }),

  // ---- categories
  implement(listCategoriesRoute, {
    tags: ["catalog"],
    handler: async ({ db }) => ({ categories: (await db.select().from(categories).orderBy(asc(categories.sort), asc(categories.slug))).map(toCategory) }),
  }),
  implement(createCategoryRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [r] = await guarded(() => db.insert(categories).values({ slug: input.slug, parentId: input.parentId ?? null, name: input.name, sort: input.sort }).returning(), "Category slug");
      return toCategory(r!);
    },
    audit: { action: "category.create", entityType: "category", entityId: (_i, o) => o.id },
  }),
  implement(updateCategoryRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      if (input.parentId === input.id) throw new ApiError(400, "invalid_parent", "A category cannot be its own parent");
      if (input.parentId) {
        // Walk up from the new parent; reaching this category means the move would create a cycle.
        const seen = new Set<string>();
        for (let cur: string | null = input.parentId; cur && !seen.has(cur); ) {
          if (cur === input.id) throw new ApiError(400, "invalid_parent", "A category cannot be moved under its own descendant");
          seen.add(cur);
          const [row] = await db.select({ p: categories.parentId }).from(categories).where(eq(categories.id, cur)).limit(1);
          cur = row?.p ?? null;
        }
      }
      const set: Partial<typeof categories.$inferInsert> = { updatedAt: new Date() };
      if (input.slug !== undefined) set.slug = input.slug;
      if (input.parentId !== undefined) set.parentId = input.parentId;
      if (input.name !== undefined) set.name = input.name;
      if (input.sort !== undefined) set.sort = input.sort;
      const [r] = await guarded(() => db.update(categories).set(set).where(eq(categories.id, input.id)).returning(), "Category slug");
      if (!r) throw new ApiError(404, "not_found", "Category not found");
      return toCategory(r);
    },
    audit: {
      action: "category.update",
      entityType: "category",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select().from(categories).where(eq(categories.id, input.id)).limit(1);
        return r ? toCategory(r) : null;
      },
    },
  }),
  implement(deleteCategoryRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [{ n } = { n: 0 }] = await db
        .select({ n: count() })
        .from(products)
        .where(and(eq(products.categoryId, input.id), isNull(products.archivedAt)));
      if (n > 0) throw new ApiError(409, "category_in_use", "Move or archive its products first");
      const [r] = await db.update(categories).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(categories.id, input.id)).returning();
      if (!r) throw new ApiError(404, "not_found", "Category not found");
      return toCategory(r);
    },
    audit: { action: "category.archive", entityType: "category", entityId: (i) => i.id },
  }),

  // ---- products (staff)
  implement(listAdminProductsRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const conds: SQL[] = [];
      conds.push(input.status ? eq(products.status, input.status) : sql`${products.status} <> 'archived'`);
      if (input.categoryId) conds.push(eq(products.categoryId, input.categoryId));
      if (input.q) {
        const p = like(input.q);
        conds.push(
          sql`(${products.slug} ilike ${p} or exists (select 1 from product_translations pt where pt.product_id = ${products.id} and pt.name ilike ${p}))`,
        );
      }
      const where = and(...conds);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(products).where(where);
      const rows = await db.select({ id: products.id }).from(products).where(where).orderBy(desc(products.updatedAt), asc(products.slug)).limit(input.limit).offset(input.offset);
      const b = await loadBundle(db, rows.map((r) => r.id));
      return {
        total: n,
        products: b.products.map((p) => {
          const a = adminDto(b, p);
          const all = a.variants.flatMap((v) => v.prices);
          const low = all.length ? all.reduce((m, x) => (x.currency === m.currency && x.amountMinor < m.amountMinor ? x : m), all[0]!) : null;
          return {
            id: p.id,
            slug: p.slug,
            categoryId: p.categoryId,
            status: p.status,
            restricted: p.restricted,
            names: Object.fromEntries(a.translations.map((t) => [t.locale, t.name])) as LocText,
            countries: a.countries,
            variantCount: a.variants.length,
            imageCount: a.images.length,
            thumb: a.images[0] ?? null,
            priceFrom: low ? { amountMinor: low.amountMinor, currency: low.currency } : null,
            updatedAt: a.updatedAt,
          };
        }),
      };
    },
  }),
  implement(getAdminProductRoute, { tags: ["catalog"], handler: ({ db, input }) => loadAdminProduct(db, input.id) }),
  implement(createProductRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [p] = await guarded(
        () =>
          db
            .insert(products)
            .values({ slug: input.slug, categoryId: input.categoryId ?? null, unit: input.unit, perishable: input.perishable, essential: input.essential })
            .returning(),
        "Product slug",
      );
      await upsertTranslations(db, p!.id, input.translations);
      await guarded(() => setCountries(db, p!.id, input.countries), "Country");
      for (const v of input.variants) {
        await guarded(() => db.insert(productVariants).values({ productId: p!.id, sku: v.sku, name: v.name, weightG: v.weightG ?? null, active: v.active }), "SKU");
      }
      return loadAdminProduct(db, p!.id);
    },
    audit: { action: "product.create", entityType: "product", entityId: (_i, o) => o.id },
  }),
  implement(updateProductRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [cur] = await db.select().from(products).where(eq(products.id, input.id)).limit(1);
      if (!cur) throw new ApiError(404, "not_found", "Product not found");
      if (input.version !== undefined && input.version !== cur.version) {
        throw new ApiError(409, "version_conflict", `Product changed since version ${input.version}; reload and retry`);
      }
      const set: Partial<typeof products.$inferInsert> = {};
      if (input.slug !== undefined) set.slug = input.slug;
      if (input.categoryId !== undefined) set.categoryId = input.categoryId;
      if (input.unit !== undefined) set.unit = input.unit;
      if (input.perishable !== undefined) set.perishable = input.perishable;
      if (input.essential !== undefined) set.essential = input.essential;
      // The version check is part of the UPDATE so two concurrent writers cannot both win.
      const where = input.version !== undefined ? and(eq(products.id, input.id), eq(products.version, input.version)) : eq(products.id, input.id);
      const updated = await guarded(() => db.update(products).set({ ...set, ...bump() }).where(where).returning({ id: products.id }), "Product slug");
      if (updated.length === 0) throw new ApiError(409, "version_conflict", "Product changed concurrently; reload and retry");
      if (input.translations) await upsertTranslations(db, input.id, input.translations);
      if (input.countries) await guarded(() => setCountries(db, input.id, input.countries!), "Country");
      return loadAdminProduct(db, input.id);
    },
    audit: auditProduct("product.update"),
  }),
  implement(archiveProductRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [r] = await db.update(products).set({ status: "archived", archivedAt: new Date(), ...bump() }).where(eq(products.id, input.id)).returning({ id: products.id });
      if (!r) throw new ApiError(404, "not_found", "Product not found");
      return loadAdminProduct(db, input.id);
    },
    audit: auditProduct("product.archive"),
  }),
  implement(publishProductRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const p = await loadAdminProduct(db, input.id);
      if (p.status === "archived") throw new ApiError(409, "archived", "Archived products cannot be published");
      const problems = publishProblems(p);
      if (problems.length) throw new ApiError(422, "not_publishable", `Cannot publish: ${problems.join("; ")}`);
      if (p.status !== "published") await setStatus(db, input.id, "published");
      return loadAdminProduct(db, input.id);
    },
    audit: auditProduct("product.publish"),
  }),
  implement(unpublishProductRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const p = await loadAdminProduct(db, input.id);
      if (p.status === "published") await setStatus(db, input.id, "draft");
      return loadAdminProduct(db, input.id);
    },
    audit: auditProduct("product.unpublish"),
  }),

  // ---- variants and prices
  implement(createVariantRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, input.id)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Product not found");
      const [v] = await guarded(
        () => db.insert(productVariants).values({ productId: input.id, sku: input.sku, name: input.name, weightG: input.weightG ?? null, active: input.active }).returning(),
        "SKU",
      );
      await touchProduct(db, input.id);
      return loadVariant(db, v!.id);
    },
    audit: { action: "variant.create", entityType: "variant", entityId: (_i, o) => o.id },
  }),
  implement(updateVariantRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const set: Partial<typeof productVariants.$inferInsert> = { updatedAt: new Date() };
      if (input.sku !== undefined) set.sku = input.sku;
      if (input.name !== undefined) set.name = input.name;
      if (input.weightG !== undefined) set.weightG = input.weightG;
      if (input.active !== undefined) set.active = input.active;
      const [r] = await guarded(() => db.update(productVariants).set(set).where(and(eq(productVariants.id, input.id), isNull(productVariants.archivedAt))).returning(), "SKU");
      if (!r) throw new ApiError(404, "not_found", "Variant not found");
      await touchProduct(db, r.productId);
      return loadVariant(db, input.id);
    },
    audit: {
      action: "variant.update",
      entityType: "variant",
      entityId: (i) => i.id,
      before: ({ db, input }) => loadVariant(db, input.id).catch(() => null),
    },
  }),
  implement(archiveVariantRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const v = await loadVariant(db, input.id);
      await db.update(productVariants).set({ archivedAt: new Date(), active: false, updatedAt: new Date() }).where(eq(productVariants.id, input.id));
      await touchProduct(db, v.productId);
      return { ...v, active: false };
    },
    audit: { action: "variant.archive", entityType: "variant", entityId: (i) => i.id },
  }),
  implement(setVariantPriceRoute, {
    tags: ["catalog"],
    handler: async ({ db, input, principal }) => {
      const productId = await productIdOfVariant(db, input.id);
      const list = await editableListForUpdate(db, input.priceListId, principal);
      const compareAt = input.compareAtMinor == null ? null : BigInt(input.compareAtMinor);
      if (compareAt !== null && compareAt <= BigInt(input.amountMinor)) throw new ApiError(400, "invalid_compare_at", "The compare-at price must be higher than the price");
      await db
        .insert(prices)
        .values({ priceListId: list.id, variantId: input.id, amountMinor: BigInt(input.amountMinor), compareAtMinor: compareAt, currency: list.currency })
        .onConflictDoUpdate({ target: [prices.priceListId, prices.variantId], set: { amountMinor: BigInt(input.amountMinor), compareAtMinor: compareAt, currency: list.currency } });
      await touchProduct(db, productId);
      return loadVariant(db, input.id);
    },
    audit: {
      action: "price.set",
      entityType: "variant",
      entityId: (i) => i.id,
      before: ({ db, input }) => loadVariant(db, input.id).then((v) => v.prices).catch(() => null),
      after: (o) => o.prices,
    },
  }),
  implement(removeVariantPriceRoute, {
    tags: ["catalog"],
    handler: async ({ db, input, principal }) => {
      const productId = await productIdOfVariant(db, input.id);
      await editableListForUpdate(db, input.priceListId, principal);
      await db.delete(prices).where(and(eq(prices.variantId, input.id), eq(prices.priceListId, input.priceListId)));
      await touchProduct(db, productId);
      return loadVariant(db, input.id);
    },
    audit: {
      action: "price.remove",
      entityType: "variant",
      entityId: (i) => i.id,
      before: ({ db, input }) => loadVariant(db, input.id).then((v) => v.prices).catch(() => null),
      after: (o) => o.prices,
    },
  }),
  implement(listPriceListsRoute, {
    tags: ["catalog"],
    handler: async ({ db }) => ({
      priceLists: (await db.select().from(priceLists).orderBy(asc(priceLists.name))).map((l) => ({
        id: l.id,
        name: l.name,
        currency: l.currency,
        countryCode: l.countryCode as "US" | null,
        version: l.version,
        status: l.status,
      })),
    }),
  }),
  implement(createPriceListRoute, {
    tags: ["catalog"],
    handler: async ({ db, input, principal }) => {
      let src: Row<typeof priceLists> | undefined;
      if (input.copyFromPriceListId) {
        [src] = await db.select().from(priceLists).where(eq(priceLists.id, input.copyFromPriceListId)).limit(1);
        if (!src) throw new ApiError(404, "not_found", "Source price list not found");
        if (src.currency !== input.currency) throw new ApiError(422, "currency_mismatch", `Source list is ${src.currency} but the new list is ${input.currency}`);
      }
      const [l] = await guarded(
        () =>
          db
            .insert(priceLists)
            .values({
              name: input.name,
              currency: input.currency,
              countryCode: input.countryCode ?? null,
              status: "draft",
              createdBy: principal?.type === "staff" ? principal.id : null,
            })
            .returning(),
        "Price list",
      );
      if (src) {
        await db.execute(sql`insert into prices (price_list_id, variant_id, amount_minor, compare_at_minor, currency)
          select ${l!.id}, variant_id, amount_minor, compare_at_minor, currency from prices where price_list_id = ${src.id}`);
      }
      return { id: l!.id, name: l!.name, currency: l!.currency, countryCode: l!.countryCode as "US" | null, version: l!.version, status: l!.status };
    },
    audit: { action: "price_list.create", entityType: "price_list", entityId: (_i, o) => o.id },
  }),
  implement(publishPriceListRoute, {
    tags: ["catalog"],
    // Owner decision 2026-12-27: a key holding pricing:publish (issued by an admin) may publish draft lists.
    handler: async ({ db, input }) => {
      const [l] = await db
        .update(priceLists)
        .set({ status: "published", publishedAt: new Date(), version: sql`${priceLists.version} + 1` })
        .where(and(eq(priceLists.id, input.id), eq(priceLists.status, "draft")))
        .returning();
      if (!l) {
        const [ex] = await db.select({ id: priceLists.id }).from(priceLists).where(eq(priceLists.id, input.id)).limit(1);
        throw ex ? new ApiError(409, "price_list_not_draft", "Price list is already published") : new ApiError(404, "not_found", "Price list not found");
      }
      return { id: l.id, name: l.name, currency: l.currency, countryCode: l.countryCode as "US" | null, version: l.version, status: l.status };
    },
    audit: { action: "price_list.publish", entityType: "price_list", entityId: (i) => i.id },
  }),

  // ---- media
  uploadMediaImpl,
  importMediaImpl,
  importMediaBulkImpl,
  implement(listMediaRoute, {
    tags: ["media"],
    handler: async ({ db, input }) => {
      const conds: SQL[] = [];
      if (input.productId) conds.push(eq(media.productId, input.productId));
      if (input.unattached) conds.push(isNull(media.productId));
      const rows = await db.select().from(media).where(and(...conds)).orderBy(desc(media.createdAt)).limit(input.limit);
      return { media: rows.map(mediaDto) };
    },
  }),
  implement(updateMediaRoute, {
    tags: ["media"],
    handler: async ({ db, input }) => {
      const set: Partial<typeof media.$inferInsert> = {};
      if (input.alt !== undefined) set.alt = input.alt;
      const [r] = Object.keys(set).length
        ? await db.update(media).set(set).where(eq(media.id, input.id)).returning()
        : await db.select().from(media).where(eq(media.id, input.id)).limit(1);
      if (!r) throw new ApiError(404, "not_found", "Media not found");
      return mediaDto(r);
    },
    audit: { action: "media.update", entityType: "media", entityId: (i) => i.id },
  }),
  implement(deleteMediaRoute, {
    tags: ["media"],
    handler: async ({ db, input, afterCommit }) => {
      const [r] = await db.delete(media).where(eq(media.id, input.id)).returning();
      if (!r) throw new ApiError(404, "not_found", "Media not found");
      afterCommit(() => removeImageFiles(r.id));
      if (r.productId) await touchProduct(db, r.productId);
      return { id: r.id, deleted: true as const };
    },
    audit: { action: "media.delete", entityType: "media", entityId: (i) => i.id },
  }),
  implement(setProductMediaRoute, {
    tags: ["media"],
    handler: async ({ db, input }) => {
      const ids = [...new Set(input.mediaIds)];
      const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, input.id)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Product not found");
      if (ids.length) {
        const found = await db.select({ id: media.id, productId: media.productId }).from(media).where(inArray(media.id, ids));
        if (found.length !== ids.length) throw new ApiError(404, "not_found", "Some media do not exist");
        if (found.some((m) => m.productId && m.productId !== input.id)) throw new ApiError(409, "media_in_use", "Some media belong to another product");
      }
      await db.update(media).set({ productId: null, sort: 0 }).where(and(eq(media.productId, input.id), ids.length ? sql`${media.id} not in ${ids}` : sql`true`));
      for (const [i, id] of ids.entries()) await db.update(media).set({ productId: input.id, sort: i }).where(eq(media.id, id));
      await touchProduct(db, input.id);
      return loadAdminProduct(db, input.id);
    },
    audit: auditProduct("product.media"),
  }),

  // ---- public catalog
  implement(publicListCategoriesRoute, {
    tags: ["shop"],
    handler: async ({ db, input }) => {
      const cats = await db.select().from(categories).where(isNull(categories.archivedAt)).orderBy(asc(categories.sort), asc(categories.slug));
      const rows = await db
        .select({ categoryId: products.categoryId, n: count() })
        .from(products)
        .where(visibleWhere(input.country, await hiddenProductIds(db, input.region)))
        .groupBy(products.categoryId);
      const own = new Map(rows.map((r) => [r.categoryId, r.n]));
      const children = group(cats, (c) => c.parentId ?? "");
      const total = (id: string, seen = new Set<string>()): number => {
        if (seen.has(id)) return 0;
        seen.add(id);
        return (own.get(id) ?? 0) + (children.get(id) ?? []).reduce((s, c) => s + total(c.id, seen), 0);
      };
      return {
        categories: cats
          .map((c) => ({ id: c.id, parentId: c.parentId, slug: c.slug, name: pickName(c.name as LocText, input.locale), sort: c.sort, productCount: total(c.id) }))
          .filter((c) => c.productCount > 0),
      };
    },
  }),
  implement(publicListProductsRoute, {
    tags: ["shop"],
    handler: async ({ db, input }) => {
      const conds: SQL[] = [visibleWhere(input.country, await hiddenProductIds(db, input.region))];
      if (input.category) {
        const cats = await db.select().from(categories).where(isNull(categories.archivedAt));
        const root = cats.find((c) => c.slug === input.category);
        if (!root) return { products: [], total: 0 };
        const ids = new Set([root.id]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const c of cats) {
            if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) {
              ids.add(c.id)
              grew = true
            }
          }
        }
        conds.push(inArray(products.categoryId, [...ids]));
      }
      if (input.q) {
        const p = like(input.q);
        conds.push(sql`exists (select 1 from product_translations pt where pt.product_id = ${products.id} and pt.approved and pt.name ilike ${p})`);
      }
      // Offer = a compare-at price on an active variant in a published list usable for the country.
      const offerExists = sql`exists (select 1 from product_variants pv join prices pr on pr.variant_id = pv.id join price_lists pl on pl.id = pr.price_list_id
        where pv.product_id = ${products.id} and pv.active and pv.archived_at is null and pr.compare_at_minor is not null and pl.status = 'published' and (pl.country_code = ${input.country} or pl.country_code is null))`;
      if (input.onSale === "true" || input.sort === "discount") conds.push(offerExists);
      const where = and(...conds);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(products).where(where);
      const discountOrder = sql`(select max((pr.compare_at_minor - pr.amount_minor) * 100.0 / pr.compare_at_minor) from product_variants pv join prices pr on pr.variant_id = pv.id join price_lists pl on pl.id = pr.price_list_id
        where pv.product_id = ${products.id} and pv.active and pv.archived_at is null and pr.compare_at_minor is not null and pl.status = 'published' and (pl.country_code = ${input.country} or pl.country_code is null)) desc nulls last`;
      const rows = await db.select({ id: products.id }).from(products).where(where)
        .orderBy(...(input.sort === "discount" ? [discountOrder, asc(products.slug)] : [asc(products.createdAt), asc(products.slug)]))
        .limit(input.limit).offset(input.offset);
      return { products: await publicDtos(db, rows.map((r) => r.id), input.country, input.locale), total: n };
    },
  }),
  implement(publicGetProductRoute, {
    tags: ["shop"],
    handler: async ({ db, input }) => {
      const [row] = await db.select({ id: products.id }).from(products).where(and(eq(products.slug, input.slug), visibleWhere(input.country, await hiddenProductIds(db, input.region)))).limit(1);
      const [dto] = row ? await publicDtos(db, [row.id], input.country, input.locale) : [];
      if (!dto) throw new ApiError(404, "not_found", "Product not found");
      return dto;
    },
  }),
];
