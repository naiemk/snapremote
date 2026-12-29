import {
  REQUESTS_BODY_MAX_BYTES,
  createContactMessageRoute,
  createProductRequestRoute,
  listProductRequestsRoute,
  normalizeSearchText,
  productRequestSummaryRoute,
  updateProductRequestRoute,
  type ProductRequestRow,
} from "@snapremote/schemas";
import { productRequests, products } from "@snapremote/db";
import { and, count, desc, eq, gte, isNotNull, lt, or, sql, type SQL } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import type { Principal } from "../auth/principal.js";
import { implement, type RouteImpl } from "../registry.js";

/** Only a real buyer session (signed-in or guest) is attached; staff and token callers are not buyers. */
const buyerUserId = (p: Principal | null): string | null => (p?.type === "user" ? p.id : null);

const toRow = (r: typeof productRequests.$inferSelect): ProductRequestRow => ({
  id: r.id,
  kind: r.kind as ProductRequestRow["kind"],
  productName: r.text,
  details: r.details,
  quantity: r.quantity,
  country: r.countryCode,
  locale: r.locale,
  name: r.name,
  email: r.email,
  whatsapp: r.whatsapp,
  contact: r.contact,
  source: r.source as ProductRequestRow["source"],
  query: r.query,
  userId: r.userId,
  status: r.status as ProductRequestRow["status"],
  note: r.note,
  linkedProductId: r.linkedProductId,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
  resolvedAt: r.resolvedAt?.toISOString() ?? null,
});

async function insertOnce(db: DbExec, values: typeof productRequests.$inferInsert): Promise<{ id: string }> {
  const [row] = await db.insert(productRequests).values(values).onConflictDoNothing().returning({ id: productRequests.id });
  if (row) return row;
  const [prior] = await db.select({ id: productRequests.id }).from(productRequests).where(eq(productRequests.idempotencyKey, values.idempotencyKey)).limit(1);
  if (!prior) throw new ApiError(409, "conflict", "Could not record the request; retry");
  return prior;
}

function filters(i: { status?: string; country?: string; source?: string; kind?: string; from?: string; to?: string }): SQL | undefined {
  const w: SQL[] = [];
  if (i.status) w.push(eq(productRequests.status, i.status));
  if (i.country) w.push(eq(productRequests.countryCode, i.country));
  if (i.source) w.push(eq(productRequests.source, i.source));
  if (i.kind) w.push(eq(productRequests.kind, i.kind));
  if (i.from) w.push(gte(productRequests.createdAt, new Date(i.from)));
  if (i.to) w.push(lt(productRequests.createdAt, new Date(i.to)));
  return w.length ? and(...w) : undefined;
}

/** The audit log is append-only, so it carries triage fields only, never the buyer's name, email, WhatsApp or free text. */
const auditView = (r: { id: string; status: string; note: string | null; linkedProductId: string | null; resolvedAt: Date | string | null }) => ({
  id: r.id,
  status: r.status,
  note: r.note,
  linkedProductId: r.linkedProductId,
  resolvedAt: r.resolvedAt instanceof Date ? r.resolvedAt.toISOString() : r.resolvedAt,
});

/** Retention: buyer identity goes after a year; contact messages also lose their text after six months. */
export async function purgeRequestPii(db: DbExec, opts: { identityDays?: number; contactDays?: number } = {}): Promise<number> {
  const idDays = opts.identityDays ?? 365;
  const ctDays = opts.contactDays ?? 180;
  const idRows = await db
    .update(productRequests)
    .set({ name: null, email: null, whatsapp: null, contact: null })
    .where(and(lt(productRequests.createdAt, sql`now() - make_interval(days => ${idDays})`), or(isNotNull(productRequests.name), isNotNull(productRequests.email), isNotNull(productRequests.whatsapp), isNotNull(productRequests.contact))))
    .returning({ id: productRequests.id });
  const ctRows = await db
    .update(productRequests)
    .set({ details: null })
    .where(and(eq(productRequests.kind, "contact"), isNotNull(productRequests.details), lt(productRequests.createdAt, sql`now() - make_interval(days => ${ctDays})`)))
    .returning({ id: productRequests.id });
  return idRows.length + ctRows.length;
}

const SUMMARY_SCAN_MAX = 20_000;

export const requestRouteImpls: RouteImpl[] = [
  implement(createProductRequestRoute, {
    tags: ["requests"],
    mcp: false,
    bodyLimit: REQUESTS_BODY_MAX_BYTES,
    optionalPrincipal: true,
    // The buyer's own request is the record; no staff audit row.
    audit: { action: "product_request.create", entityType: "product_request", entityId: (_i, o) => o.id, skip: () => true },
    handler: async ({ db, input, principal }) => {
      if (input.website?.trim()) return { id: randomUUID() }; // honeypot: fake success, store nothing
      return insertOnce(db, {
        countryCode: input.country,
        locale: input.locale,
        text: input.productName,
        details: input.details ?? null,
        quantity: input.quantity ?? null,
        name: input.name ?? null,
        email: input.email ?? null,
        whatsapp: input.whatsapp ?? null,
        contact: input.contact ?? null,
        source: input.source,
        query: input.query ?? null,
        userId: buyerUserId(principal),
        idempotencyKey: `pr:${input.idempotencyKey}`,
      });
    },
  }),

  // Care issues are tied to an order and a buyer account (order_id, user_id are required), so a guest message cannot live
  // there. Contact messages are stored in product_requests with kind='contact'; list_product_requests?kind=contact reads them.
  implement(createContactMessageRoute, {
    tags: ["requests"],
    mcp: false,
    bodyLimit: REQUESTS_BODY_MAX_BYTES,
    optionalPrincipal: true,
    audit: { action: "contact_message.create", entityType: "product_request", entityId: (_i, o) => o.id, skip: () => true },
    handler: async ({ db, input, principal }) => {
      if (input.website?.trim()) return { id: randomUUID() };
      return insertOnce(db, {
        kind: "contact",
        countryCode: input.country ?? null,
        locale: input.locale,
        text: "Contact message",
        details: input.message,
        name: input.name ?? null,
        email: input.email ?? null,
        whatsapp: input.whatsapp ?? null,
        source: input.source,
        userId: buyerUserId(principal),
        idempotencyKey: `ct:${input.idempotencyKey}`,
      });
    },
  }),

  implement(listProductRequestsRoute, {
    tags: ["requests"],
    handler: async ({ db, input }) => {
      const where = filters(input);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(productRequests).where(where);
      const rows = await db.select().from(productRequests).where(where).orderBy(desc(productRequests.createdAt), desc(productRequests.id)).limit(input.limit).offset(input.offset);
      return { requests: rows.map(toRow), total: n };
    },
  }),

  implement(productRequestSummaryRoute, {
    tags: ["requests"],
    handler: async ({ db, input }) => {
      const where = filters({ ...input, kind: "product" });
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(productRequests).where(where);
      const rows = await db
        .select({ text: productRequests.text, country: productRequests.countryCode, createdAt: productRequests.createdAt })
        .from(productRequests)
        .where(where)
        .orderBy(desc(productRequests.createdAt))
        .limit(SUMMARY_SCAN_MAX);
      const groups = new Map<string, { sample: string; count: number; countries: Set<string>; last: Date }>();
      for (const r of rows) {
        const key = normalizeSearchText(r.text) || r.text.trim().toLowerCase();
        const g = groups.get(key);
        if (g) {
          g.count++;
          if (r.country) g.countries.add(r.country);
          if (r.createdAt > g.last) g.last = r.createdAt;
        } else groups.set(key, { sample: r.text, count: 1, countries: new Set(r.country ? [r.country] : []), last: r.createdAt });
      }
      const items = [...groups.entries()]
        .sort((a, b) => b[1].count - a[1].count || b[1].last.getTime() - a[1].last.getTime() || a[0].localeCompare(b[0]))
        .slice(0, input.limit)
        .map(([name, g]) => ({ name, sample: g.sample, count: g.count, countries: [...g.countries].sort(), lastSeen: g.last.toISOString() }));
      return { items, totalRequests: n };
    },
  }),

  implement(updateProductRequestRoute, {
    tags: ["requests"],
    audit: {
      action: "product_request.update",
      entityType: "product_request",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select().from(productRequests).where(eq(productRequests.id, input.id)).limit(1);
        return r ? auditView(r) : null;
      },
      after: (o) => auditView(o),
    },
    handler: async ({ db, input }) => {
      if (input.linkedProductId) {
        const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, input.linkedProductId)).limit(1);
        if (!p) throw new ApiError(404, "not_found", "Linked product not found");
      }
      const now = new Date();
      const [r] = await db
        .update(productRequests)
        .set({
          status: input.status,
          resolvedAt: input.status === "added" || input.status === "declined" ? now : null,
          updatedAt: now,
          ...(input.note !== undefined ? { note: input.note || null } : {}),
          ...(input.linkedProductId !== undefined ? { linkedProductId: input.linkedProductId } : {}),
        })
        .where(eq(productRequests.id, input.id))
        .returning();
      if (!r) throw new ApiError(404, "not_found", "Request not found");
      return toRow(r);
    },
  }),
];
