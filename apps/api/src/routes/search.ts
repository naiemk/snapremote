import {
  createProductRequestRoute,
  createSearchSynonymRoute,
  deleteSearchSynonymRoute,
  listProductRequestsRoute,
  listSearchSynonymsRoute,
  normalizeSearchText,
  popularSearchesRoute,
  searchProductsRoute,
  updateProductRequestRoute,
  type Locale,
  type ProductRequestDto,
  type SearchSynonym,
} from "@snapremote/schemas";
import { productRequests, productSearchIndex, productTranslations, products, searchQueries, searchSynonyms } from "@snapremote/db";
import { and, count, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import { publicDtos, visibleWhere } from "./catalog.js";

const MIN_SCORE = 0.5;
const MAX_ALTERNATIVES = 12;

/** Rebuilds the normalised search document of published products that are new or changed since they were indexed. */
export async function refreshSearchIndex(db: DbExec): Promise<number> {
  const stale = await db.execute<{ id: string; slug: string }>(sql`
    select p.id, p.slug from products p
    left join product_search_index i on i.product_id = p.id
    where p.status = 'published' and p.archived_at is null and (
      i.product_id is null or i.indexed_at <= p.updated_at
      or exists (select 1 from product_translations t where t.product_id = p.id and t.updated_at >= i.indexed_at))
    limit 500`);
  const rows = stale.rows as { id: string; slug: string }[];
  if (!rows.length) return 0;
  const tr = await db
    .select({ productId: productTranslations.productId, name: productTranslations.name })
    .from(productTranslations)
    .where(and(inArray(productTranslations.productId, rows.map((r) => r.id)), eq(productTranslations.approved, true)));
  const names = new Map<string, string[]>();
  for (const t of tr) names.set(t.productId, [...(names.get(t.productId) ?? []), t.name]);
  for (const r of rows) {
    const doc = normalizeSearchText([...(names.get(r.id) ?? []), r.slug.replace(/-/g, " ")].join(" "));
    await db
      .insert(productSearchIndex)
      .values({ productId: r.id, doc })
      .onConflictDoUpdate({ target: productSearchIndex.productId, set: { doc, indexedAt: new Date() } });
  }
  return rows.length;
}

/** Alternative token lists for a query: the query itself plus synonym/transliteration swaps (staff-managed, both directions). */
export async function expandQuery(db: DbExec, q: string): Promise<string[][]> {
  const norm = normalizeSearchText(q);
  const tokens = norm.split(" ").filter(Boolean);
  if (!tokens.length) return [];
  const keys = [...new Set([norm, ...tokens])];
  const syn = await db
    .select({ term: searchSynonyms.term, alias: searchSynonyms.alias })
    .from(searchSynonyms)
    .where(or(inArray(searchSynonyms.term, keys), inArray(searchSynonyms.alias, keys)));
  const others = (key: string) => syn.flatMap((s) => (s.term === key ? [s.alias] : s.alias === key ? [s.term] : []));
  const alts: string[][] = [tokens];
  for (const o of others(norm)) alts.push(o.split(" ").filter(Boolean));
  tokens.forEach((tok, i) => {
    if (tokens.length === 1) return; // whole-query case handled above
    for (const o of others(tok)) alts.push([...tokens.slice(0, i), ...o.split(" ").filter(Boolean), ...tokens.slice(i + 1)]);
  });
  const seen = new Set<string>();
  return alts.filter((a) => a.length && !seen.has(a.join(" ")) && seen.add(a.join(" "))).slice(0, MAX_ALTERNATIVES);
}

const tokenScore = (t: string): SQL =>
  sql`(case when position(${t} in ${productSearchIndex.doc}) > 0 then 1.0 when char_length(${t}) >= 3 then word_similarity(${t}, ${productSearchIndex.doc}) else 0.0 end)`;
const altScore = (alt: string[]): SQL => (alt.length === 1 ? tokenScore(alt[0]!) : sql`least(${sql.join(alt.map(tokenScore), sql`, `)})`);

export async function popularQueries(db: DbExec, country: string, limit: number): Promise<string[]> {
  const rows = await db
    .select({ query: searchQueries.query })
    .from(searchQueries)
    .where(eq(searchQueries.countryCode, country))
    .orderBy(desc(searchQueries.hits), desc(searchQueries.lastAt))
    .limit(limit);
  return rows.map((r) => r.query);
}

const toRequest = (r: typeof productRequests.$inferSelect): ProductRequestDto => ({
  id: r.id,
  countryCode: r.countryCode,
  locale: r.locale,
  text: r.text,
  details: r.details,
  contact: r.contact,
  userId: r.userId,
  status: r.status as ProductRequestDto["status"],
  createdAt: r.createdAt.toISOString(),
  resolvedAt: r.resolvedAt?.toISOString() ?? null,
});
const toSynonym = (r: typeof searchSynonyms.$inferSelect): SearchSynonym => ({ id: r.id, term: r.term, alias: r.alias, kind: r.kind as SearchSynonym["kind"], createdAt: r.createdAt.toISOString() });

export const searchRoutes: RouteImpl[] = [
  implement(searchProductsRoute, {
    tags: ["shop"],
    handler: async ({ db, input }) => {
      await refreshSearchIndex(db);
      const alts = await expandQuery(db, input.q);
      if (!alts.length) return { products: [], total: 0, suggestions: await popularQueries(db, input.country, 5) };
      const score = sql<number>`greatest(${sql.join(alts.map(altScore), sql`, `)})`;
      const where = and(visibleWhere(input.country), sql`${score} >= ${MIN_SCORE}`);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(products).innerJoin(productSearchIndex, eq(productSearchIndex.productId, products.id)).where(where);
      const rows = await db
        .select({ id: products.id })
        .from(products)
        .innerJoin(productSearchIndex, eq(productSearchIndex.productId, products.id))
        .where(where)
        .orderBy(desc(score), products.slug)
        .limit(input.limit)
        .offset(input.offset);
      const dtos = await publicDtos(db, rows.map((r) => r.id), input.country, input.locale as Locale);
      const order = new Map(rows.map((r, i) => [r.id, i]));
      dtos.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      const norm = normalizeSearchText(input.q);
      if (n > 0 && input.offset === 0 && norm.length >= 2 && norm.length <= 60) {
        await db
          .insert(searchQueries)
          .values({ countryCode: input.country, query: norm })
          .onConflictDoUpdate({ target: [searchQueries.countryCode, searchQueries.query], set: { hits: sql`${searchQueries.hits} + 1`, lastAt: new Date() } })
          .catch(() => undefined);
      }
      return { products: dtos, total: n, suggestions: n === 0 ? await popularQueries(db, input.country, 5) : [] };
    },
  }),
  implement(popularSearchesRoute, {
    tags: ["shop"],
    handler: async ({ db, input }) => ({ queries: await popularQueries(db, input.country, input.limit) }),
  }),

  implement(createProductRequestRoute, {
    tags: ["shop"],
    // Anonymous buyers can ask; the request itself is the record, so no staff audit row.
    audit: { action: "product_request.create", entityType: "product_request", entityId: (_i, o) => o.id, skip: () => true },
    handler: async ({ db, input }) => {
      const [row] = await db
        .insert(productRequests)
        .values({ countryCode: input.country, locale: input.locale, text: input.text, details: input.details || null, contact: input.contact || null, idempotencyKey: input.idempotencyKey })
        .onConflictDoNothing()
        .returning({ id: productRequests.id });
      if (row) return { id: row.id, replayed: false };
      const [prior] = await db.select({ id: productRequests.id }).from(productRequests).where(eq(productRequests.idempotencyKey, input.idempotencyKey)).limit(1);
      if (!prior) throw new ApiError(409, "conflict", "Could not record the request; retry");
      return { id: prior.id, replayed: true };
    },
  }),
  implement(listProductRequestsRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const where = input.status ? eq(productRequests.status, input.status) : undefined;
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(productRequests).where(where);
      const rows = await db.select().from(productRequests).where(where).orderBy(desc(productRequests.createdAt)).limit(input.limit).offset(input.offset);
      return { requests: rows.map(toRequest), total: n };
    },
  }),
  implement(updateProductRequestRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [r] = await db
        .update(productRequests)
        .set({ status: input.status, resolvedAt: input.status === "open" ? null : new Date() })
        .where(eq(productRequests.id, input.id))
        .returning();
      if (!r) throw new ApiError(404, "not_found", "Request not found");
      return toRequest(r);
    },
    audit: { action: "product_request.update", entityType: "product_request", entityId: (i) => i.id },
  }),

  implement(listSearchSynonymsRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const q = input.q ? normalizeSearchText(input.q) : "";
      const rows = await db
        .select()
        .from(searchSynonyms)
        .where(q ? or(sql`${searchSynonyms.term} like ${`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`, sql`${searchSynonyms.alias} like ${`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`) : undefined)
        .orderBy(searchSynonyms.term, searchSynonyms.alias)
        .limit(input.limit);
      return { synonyms: rows.map(toSynonym) };
    },
  }),
  implement(createSearchSynonymRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const term = normalizeSearchText(input.term);
      const alias = normalizeSearchText(input.alias);
      if (!term || !alias || term === alias) throw new ApiError(400, "validation_error", "Term and alias must differ once normalised");
      // Synonyms work in both directions, so the reversed pair is the same entry.
      const [rev] = await db.select({ id: searchSynonyms.id }).from(searchSynonyms).where(and(eq(searchSynonyms.term, alias), eq(searchSynonyms.alias, term))).limit(1);
      if (rev) throw new ApiError(409, "exists", "This synonym already exists");
      const [r] = await db.insert(searchSynonyms).values({ term, alias, kind: input.kind }).onConflictDoNothing().returning();
      if (!r) throw new ApiError(409, "exists", "This synonym already exists");
      return toSynonym(r);
    },
    audit: { action: "search_synonym.create", entityType: "search_synonym", entityId: (_i, o) => o.id },
  }),
  implement(deleteSearchSynonymRoute, {
    tags: ["catalog"],
    handler: async ({ db, input }) => {
      const [r] = await db.delete(searchSynonyms).where(eq(searchSynonyms.id, input.id)).returning({ id: searchSynonyms.id });
      if (!r) throw new ApiError(404, "not_found", "Synonym not found");
      return { id: r.id, deleted: true as const };
    },
    audit: { action: "search_synonym.delete", entityType: "search_synonym", entityId: (i) => i.id },
  }),
];
