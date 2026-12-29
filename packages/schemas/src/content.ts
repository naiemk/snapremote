import { z } from "zod";
import { defineRoute } from "./route.js";
import { countryCodeSchema, localeSchema } from "./commerce.js";
import { regionSchema } from "./regions.js";
import { publicProductSchema } from "./catalog.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const slugSchema = z.string().min(1).max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lowercase letters, digits and dashes");

export const CONTENT_KINDS = ["occasion", "page"] as const;
export const contentKindSchema = z.enum(CONTENT_KINDS);
export type ContentKind = z.infer<typeof contentKindSchema>;
export const contentStatusSchema = z.enum(["draft", "published"]);

const shortText = z.partialRecord(localeSchema, z.string().max(200));
/** Plain text per locale; blank lines separate paragraphs. No HTML. */
const longText = z.partialRecord(localeSchema, z.string().max(20000));
const titleSchema = shortText.refine((t) => Object.values(t).some((v) => v && v.trim()), "at least one locale needs a title");

/** Live = published, publishAt reached (or unset) and unpublishAt not reached (or unset). */
export function isContentLive(p: { status: string; publishAt: string | null; unpublishAt: string | null }, now: Date = new Date()): boolean {
  if (p.status !== "published") return false;
  if (p.publishAt && new Date(p.publishAt) > now) return false;
  if (p.unpublishAt && new Date(p.unpublishAt) <= now) return false;
  return true;
}

export const adminContentPageSchema = z.object({
  id: uuid,
  kind: contentKindSchema,
  slug: z.string(),
  title: shortText,
  summary: shortText,
  body: longText,
  heroEmoji: z.string().nullable(),
  /** Empty = every country. */
  countryCodes: z.array(countryCodeSchema),
  status: contentStatusSchema,
  publishAt: iso.nullable(),
  unpublishAt: iso.nullable(),
  deadlineAt: iso.nullable(),
  /** Ordered product ids shown on the page. */
  productIds: z.array(uuid),
  /** Computed now: is the page visible to shoppers. */
  live: z.boolean(),
  createdAt: iso,
  updatedAt: iso,
});
export type AdminContentPage = z.infer<typeof adminContentPageSchema>;

export const publicContentSummarySchema = z.object({
  id: uuid,
  kind: contentKindSchema,
  slug: z.string(),
  title: z.string(),
  summary: z.string(),
  heroEmoji: z.string().nullable(),
  deadlineAt: iso.nullable(),
});
export type PublicContentSummary = z.infer<typeof publicContentSummarySchema>;

export const publicContentPageSchema = publicContentSummarySchema.extend({
  locale: localeSchema,
  /** Paragraphs. */
  body: z.array(z.string()),
  products: z.array(publicProductSchema),
});
export type PublicContentPage = z.infer<typeof publicContentPageSchema>;

// ---- admin ---------------------------------------------------------------------------------
export const listContentPagesRoute = defineRoute({
  name: "list_content_pages",
  method: "GET",
  path: "/v1/admin/content-pages",
  input: z.object({ kind: contentKindSchema.optional() }),
  output: z.object({ pages: z.array(adminContentPageSchema) }),
  scope: "content:read",
});

export const getContentPageRoute = defineRoute({
  name: "get_content_page",
  method: "GET",
  path: "/v1/admin/content-pages/:id",
  input: z.object({ id: uuid }),
  output: adminContentPageSchema,
  scope: "content:read",
});

const editable = {
  summary: shortText,
  body: longText,
  heroEmoji: z.string().max(16).nullish(),
  countryCodes: z.array(countryCodeSchema).max(50),
  publishAt: iso.nullish(),
  unpublishAt: iso.nullish(),
  deadlineAt: iso.nullish(),
};

export const createContentPageRoute = defineRoute({
  name: "create_content_page",
  method: "POST",
  path: "/v1/admin/content-pages",
  input: z.object({
    kind: contentKindSchema,
    slug: slugSchema,
    title: titleSchema,
    summary: editable.summary.default({}),
    body: editable.body.default({}),
    heroEmoji: editable.heroEmoji,
    countryCodes: editable.countryCodes.default([]),
    status: contentStatusSchema.default("draft"),
    publishAt: editable.publishAt,
    unpublishAt: editable.unpublishAt,
    deadlineAt: editable.deadlineAt,
    productIds: z.array(uuid).max(100).default([]),
  }),
  output: adminContentPageSchema,
  scope: "content:write",
});

export const updateContentPageRoute = defineRoute({
  name: "update_content_page",
  method: "PATCH",
  path: "/v1/admin/content-pages/:id",
  input: z.object({
    id: uuid,
    slug: slugSchema.optional(),
    title: titleSchema.optional(),
    summary: editable.summary.optional(),
    body: editable.body.optional(),
    heroEmoji: editable.heroEmoji,
    countryCodes: editable.countryCodes.optional(),
    /** published + a future publishAt = scheduled; clear publishAt to go live now. */
    status: contentStatusSchema.optional(),
    publishAt: editable.publishAt,
    unpublishAt: editable.unpublishAt,
    deadlineAt: editable.deadlineAt,
    productIds: z.array(uuid).max(100).optional(),
  }),
  output: adminContentPageSchema,
  scope: "content:write",
});

export const deleteContentPageRoute = defineRoute({
  name: "delete_content_page",
  method: "DELETE",
  path: "/v1/admin/content-pages/:id",
  input: z.object({ id: uuid }),
  output: z.object({ id: uuid, deleted: z.literal(true) }),
  scope: "content:write",
});

// ---- public (shop) -------------------------------------------------------------------------
const publicCtx = { locale: localeSchema.default("en"), country: countryCodeSchema, region: regionSchema.optional() };

export const browseContentPagesRoute = defineRoute({
  name: "browse_content_pages",
  method: "GET",
  path: "/v1/content/pages",
  input: z.object({ ...publicCtx, kind: contentKindSchema.optional() }),
  output: z.object({ pages: z.array(publicContentSummarySchema) }),
  scope: "public",
});

export const browseContentPageRoute = defineRoute({
  name: "browse_content_page",
  method: "GET",
  path: "/v1/content/pages/:kind/:slug",
  input: z.object({ ...publicCtx, kind: contentKindSchema, slug: z.string() }),
  output: publicContentPageSchema,
  scope: "public",
});
