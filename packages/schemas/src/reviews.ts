import { z } from "zod";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const REVIEW_STATES = ["pending", "published", "rejected"] as const;
export const reviewStateSchema = z.enum(REVIEW_STATES);
export type ReviewState = z.infer<typeof reviewStateSchema>;

export const reviewSchema = z.object({
  id: uuid,
  orderId: uuid,
  deliveryId: uuid,
  rating: z.number().int().min(1).max(5),
  comment: z.string().nullable(),
  recipientFeedback: z.string().nullable(),
  state: reviewStateSchema,
  createdAt: iso,
});
export type ReviewDto = z.infer<typeof reviewSchema>;

/** A delivered delivery the buyer has not rated yet: drives the review prompt. */
export const reviewPromptSchema = z.object({
  deliveryId: uuid,
  orderId: uuid,
  orderRef: z.string(),
  deliveryRef: z.string(),
  recipientName: z.string().nullable(),
  deliveredAt: iso.nullable(),
});
export type ReviewPromptDto = z.infer<typeof reviewPromptSchema>;

export const createReviewRoute = defineRoute({
  name: "create_review",
  method: "POST",
  path: "/v1/reviews",
  input: z.object({
    deliveryId: uuid,
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(2000).optional(),
    /** What the recipient thought, optional. */
    recipientFeedback: z.string().trim().max(2000).optional(),
    idempotencyKey,
  }),
  output: z.object({ review: reviewSchema, replayed: z.boolean() }),
  scope: "self",
});

export const listMyReviewsRoute = defineRoute({
  name: "list_my_reviews",
  method: "GET",
  path: "/v1/reviews/mine",
  input: z.object({}),
  output: z.object({ reviews: z.array(reviewSchema), pending: z.array(reviewPromptSchema) }),
  scope: "self",
});

export const publicReviewSchema = z.object({
  id: uuid,
  rating: z.number().int().min(1).max(5),
  comment: z.string().nullable(),
  /** First name only. */
  authorName: z.string().nullable(),
  createdAt: iso,
});
export type PublicReviewDto = z.infer<typeof publicReviewSchema>;

export const listProductReviewsRoute = defineRoute({
  name: "list_product_reviews",
  method: "GET",
  path: "/v1/products/:slug/reviews",
  input: z.object({ slug: z.string().min(1).max(120), /** The shop market: only reviews of deliveries to this country are returned. */ country: z.string().trim().toUpperCase().length(2), limit: z.coerce.number().int().min(1).max(50).default(10), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ count: z.number().int().nonnegative(), average: z.number().min(0).max(5).nullable(), reviews: z.array(publicReviewSchema) }),
  scope: "public",
});

export const adminReviewSchema = reviewSchema.extend({
  userId: uuid,
  userEmail: z.string().nullable(),
  orderRef: z.string(),
  moderationNote: z.string().nullable(),
  moderatedAt: iso.nullable(),
});
export type AdminReviewDto = z.infer<typeof adminReviewSchema>;

export const listAdminReviewsRoute = defineRoute({
  name: "list_admin_reviews",
  method: "GET",
  path: "/v1/admin/reviews",
  input: z.object({ state: reviewStateSchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ reviews: z.array(adminReviewSchema) }),
  scope: "reviews:read",
});

export const moderateReviewRoute = defineRoute({
  name: "moderate_review",
  method: "POST",
  path: "/v1/admin/reviews/:id/moderate",
  input: z.object({ id: uuid, decision: z.enum(["publish", "reject"]), note: z.string().trim().max(500).optional(), idempotencyKey }),
  output: z.object({ review: adminReviewSchema }),
  scope: "reviews:moderate",
});
