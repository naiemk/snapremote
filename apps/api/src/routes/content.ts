import {
  browseContentPageRoute,
  browseContentPagesRoute,
  createContentPageRoute,
  deleteContentPageRoute,
  getContentPageRoute,
  isContentLive,
  listContentPagesRoute,
  updateContentPageRoute,
  type AdminContentPage,
  type Locale,
} from "@snapremote/schemas";
import { contentPageProducts, contentPages, products } from "@snapremote/db";
import { hiddenProductIds } from "../regions.js";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import { publicDtos, visibleWhere } from "./catalog.js";

type Row = typeof contentPages.$inferSelect;
type Loc = Partial<Record<Locale, string>>;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const pick = (t: Loc, locale: Locale): string => t[locale]?.trim() || t.en?.trim() || Object.values(t).find((v) => v?.trim()) || "";

function toAdmin(r: Row, productIds: string[]): AdminContentPage {
  const dto = {
    id: r.id,
    kind: r.kind as AdminContentPage["kind"],
    slug: r.slug,
    title: r.title as Loc,
    summary: r.summary as Loc,
    body: r.body as Loc,
    heroEmoji: r.heroEmoji,
    countryCodes: r.countryCodes as AdminContentPage["countryCodes"],
    status: r.status as AdminContentPage["status"],
    publishAt: iso(r.publishAt),
    unpublishAt: iso(r.unpublishAt),
    deadlineAt: iso(r.deadlineAt),
    productIds,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
  return { ...dto, live: isContentLive(dto) };
}

async function load(db: DbExec, filter: { id?: string; kind?: string } = {}): Promise<AdminContentPage[]> {
  const where = and(filter.id ? eq(contentPages.id, filter.id) : undefined, filter.kind ? eq(contentPages.kind, filter.kind) : undefined);
  const rows = await db.select().from(contentPages).where(where).orderBy(asc(contentPages.kind), asc(contentPages.slug));
  if (rows.length === 0) return [];
  const links = await db
    .select()
    .from(contentPageProducts)
    .where(inArray(contentPageProducts.pageId, rows.map((r) => r.id)))
    .orderBy(asc(contentPageProducts.sort));
  return rows.map((r) =>
    toAdmin(
      r,
      links.filter((l) => l.pageId === r.id).map((l) => l.productId),
    ),
  );
}

async function one(db: DbExec, id: string): Promise<AdminContentPage> {
  const [p] = await load(db, { id });
  if (!p) throw new ApiError(404, "not_found", "Content page not found");
  return p;
}

async function setProducts(db: DbExec, pageId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length) {
    const found = await db.select({ id: products.id }).from(products).where(inArray(products.id, unique));
    if (found.length !== unique.length) throw new ApiError(400, "invalid_reference", "A referenced product does not exist");
  }
  await db.delete(contentPageProducts).where(eq(contentPageProducts.pageId, pageId));
  if (unique.length) await db.insert(contentPageProducts).values(unique.map((productId, sort) => ({ pageId, productId, sort })));
}

function checkWindow(publishAt: Date | null, unpublishAt: Date | null) {
  if (publishAt && unpublishAt && unpublishAt <= publishAt) throw new ApiError(400, "invalid_schedule", "unpublishAt must be after publishAt");
}
const date = (v: string | null | undefined) => (v ? new Date(v) : null);

async function guardSlug<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const c = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
    if (c === "23505") throw new ApiError(409, "slug_taken", "A page with this kind and slug already exists");
    throw e;
  }
}

const liveWhere = sql`${contentPages.status} = 'published' and (${contentPages.publishAt} is null or ${contentPages.publishAt} <= now()) and (${contentPages.unpublishAt} is null or ${contentPages.unpublishAt} > now())`;
const countryWhere = (country: string) => sql`(cardinality(${contentPages.countryCodes}) = 0 or ${country} = any(${contentPages.countryCodes}))`;

const auditPage = (action: string) => ({
  action,
  entityType: "content_page",
  entityId: (_i: unknown, o: { id: string }) => o.id,
  before: async ({ db, input }: { db: DbExec; input: { id: string } }) => (await load(db, { id: input.id }))[0] ?? null,
});

export const contentRoutes: RouteImpl[] = [
  implement(listContentPagesRoute, {
    tags: ["content"],
    handler: async ({ db, input }) => ({ pages: await load(db, { kind: input.kind }) }),
  }),
  implement(getContentPageRoute, { tags: ["content"], handler: async ({ db, input }) => one(db, input.id) }),

  implement(createContentPageRoute, {
    tags: ["content"],
    handler: async ({ db, input }) => {
      const publishAt = date(input.publishAt);
      const unpublishAt = date(input.unpublishAt);
      checkWindow(publishAt, unpublishAt);
      const [row] = await guardSlug(() =>
        db
          .insert(contentPages)
          .values({
            kind: input.kind,
            slug: input.slug,
            title: input.title,
            summary: input.summary,
            body: input.body,
            heroEmoji: input.heroEmoji ?? null,
            countryCodes: input.countryCodes,
            status: input.status,
            publishAt,
            unpublishAt,
            deadlineAt: date(input.deadlineAt),
          })
          .returning(),
      );
      await setProducts(db, row!.id, input.productIds);
      return one(db, row!.id);
    },
    audit: { action: "content_page.create", entityType: "content_page", entityId: (_i, o) => o.id },
  }),

  implement(updateContentPageRoute, {
    tags: ["content"],
    handler: async ({ db, input }) => {
      const cur = await one(db, input.id);
      const publishAt = input.publishAt === undefined ? date(cur.publishAt) : date(input.publishAt);
      const unpublishAt = input.unpublishAt === undefined ? date(cur.unpublishAt) : date(input.unpublishAt);
      checkWindow(publishAt, unpublishAt);
      const set: Partial<typeof contentPages.$inferInsert> = { updatedAt: new Date(), publishAt, unpublishAt };
      if (input.slug !== undefined) set.slug = input.slug;
      if (input.title !== undefined) set.title = input.title;
      if (input.summary !== undefined) set.summary = input.summary;
      if (input.body !== undefined) set.body = input.body;
      if (input.heroEmoji !== undefined) set.heroEmoji = input.heroEmoji;
      if (input.countryCodes !== undefined) set.countryCodes = input.countryCodes;
      if (input.status !== undefined) set.status = input.status;
      if (input.deadlineAt !== undefined) set.deadlineAt = date(input.deadlineAt);
      await guardSlug(() => db.update(contentPages).set(set).where(eq(contentPages.id, input.id)));
      if (input.productIds) await setProducts(db, input.id, input.productIds);
      return one(db, input.id);
    },
    audit: auditPage("content_page.update"),
  }),

  implement(deleteContentPageRoute, {
    tags: ["content"],
    handler: async ({ db, input }) => {
      await one(db, input.id);
      await db.delete(contentPages).where(eq(contentPages.id, input.id));
      return { id: input.id, deleted: true as const };
    },
    audit: { ...auditPage("content_page.delete"), after: () => null },
  }),

  implement(browseContentPagesRoute, {
    tags: ["shop"],
    handler: async ({ db, input }) => {
      const rows = await db
        .select()
        .from(contentPages)
        .where(and(liveWhere, countryWhere(input.country), input.kind ? eq(contentPages.kind, input.kind) : undefined))
        .orderBy(asc(contentPages.deadlineAt), asc(contentPages.slug));
      return {
        pages: rows.map((r) => ({
          id: r.id,
          kind: r.kind as "occasion" | "page",
          slug: r.slug,
          title: pick(r.title as Loc, input.locale),
          summary: pick(r.summary as Loc, input.locale),
          heroEmoji: r.heroEmoji,
          deadlineAt: iso(r.deadlineAt),
        })),
      };
    },
  }),

  implement(browseContentPageRoute, {
    tags: ["shop"],
    handler: async ({ db, input }) => {
      const [r] = await db
        .select()
        .from(contentPages)
        .where(and(eq(contentPages.kind, input.kind), eq(contentPages.slug, input.slug), liveWhere, countryWhere(input.country)))
        .limit(1);
      if (!r) throw new ApiError(404, "not_found", "Page not found");
      const links = await db.select().from(contentPageProducts).where(eq(contentPageProducts.pageId, r.id)).orderBy(asc(contentPageProducts.sort));
      // Only products visible in this country (published, available, priced) are shown.
      const ok = links.length
        ? await db.select({ id: products.id }).from(products).where(and(inArray(products.id, links.map((l) => l.productId)), visibleWhere(input.country, await hiddenProductIds(db, input.region))))
        : [];
      const visible = ok.length ? await publicDtos(db, ok.map((o) => o.id), input.country, input.locale) : [];
      const order = new Map(links.map((l, i) => [l.productId, i]));
      visible.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      return {
        id: r.id,
        kind: r.kind as "occasion" | "page",
        slug: r.slug,
        title: pick(r.title as Loc, input.locale),
        summary: pick(r.summary as Loc, input.locale),
        heroEmoji: r.heroEmoji,
        deadlineAt: iso(r.deadlineAt),
        locale: input.locale,
        body: pick(r.body as Loc, input.locale).split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean),
        products: visible,
      };
    },
  }),
];
