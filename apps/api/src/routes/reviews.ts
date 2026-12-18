import { createReviewRoute, listAdminReviewsRoute, listMyReviewsRoute, listProductReviewsRoute, moderateReviewRoute, type AdminReviewDto, type ReviewDto } from "@snapremote/schemas";
import { deliveries, orderItems, orders, productVariants, products, recipients, reviews, users, type Db } from "@snapremote/db";
import { and, desc, eq, inArray, notExists, sql } from "drizzle-orm";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";

type ReviewRow = typeof reviews.$inferSelect;

function buyerId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts can write reviews");
  return p.id;
}

const dto = (r: ReviewRow): ReviewDto => ({
  id: r.id,
  orderId: r.orderId,
  deliveryId: r.deliveryId,
  rating: r.rating,
  comment: r.comment,
  recipientFeedback: r.recipientFeedback,
  state: r.state as ReviewDto["state"],
  createdAt: r.createdAt.toISOString(),
});

async function adminDtos(db: Db, ids: string[]): Promise<AdminReviewDto[]> {
  if (!ids.length) return [];
  const rows = await db
    .select({ r: reviews, email: users.email, orderRef: orders.ref })
    .from(reviews)
    .innerJoin(users, eq(users.id, reviews.userId))
    .innerJoin(orders, eq(orders.id, reviews.orderId))
    .where(inArray(reviews.id, ids))
    .orderBy(desc(reviews.createdAt));
  return rows.map(({ r, email, orderRef }) => ({ ...dto(r), userId: r.userId, userEmail: email, orderRef, moderationNote: r.moderationNote, moderatedAt: r.moderatedAt?.toISOString() ?? null }));
}

export const reviewRouteImpls: RouteImpl[] = [
  implement(createReviewRoute, {
    tags: ["reviews"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      const [d] = await db
        .select({ id: deliveries.id, orderId: deliveries.orderId, state: deliveries.state, userId: orders.userId })
        .from(deliveries)
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .where(eq(deliveries.id, input.deliveryId))
        .limit(1);
      if (!d || d.userId !== uid) throw new ApiError(404, "not_found", "Delivery not found");
      const [prior] = await db.select().from(reviews).where(eq(reviews.deliveryId, d.id)).limit(1);
      if (prior) {
        if (prior.idempotencyKey === input.idempotencyKey) return { review: dto(prior), replayed: true };
        throw new ApiError(409, "already_reviewed", "This delivery has already been reviewed");
      }
      if (d.state !== "delivered") throw new ApiError(422, "not_delivered", "You can review a delivery once it has been delivered");
      const [row] = await db
        .insert(reviews)
        .values({ userId: uid, orderId: d.orderId, deliveryId: d.id, rating: input.rating, comment: input.comment || null, recipientFeedback: input.recipientFeedback || null, idempotencyKey: input.idempotencyKey })
        .onConflictDoNothing()
        .returning();
      if (!row) throw new ApiError(409, "already_reviewed", "This delivery has already been reviewed");
      return { review: dto(row), replayed: false };
    },
    audit: { action: "review.create", entityType: "review", entityId: (_i, o) => o.review.id, skip: (_b, o) => o.replayed, after: (o) => ({ deliveryId: o.review.deliveryId, rating: o.review.rating }) },
  }),

  implement(listMyReviewsRoute, {
    tags: ["reviews"],
    handler: async ({ db, principal }) => {
      const uid = buyerId(principal);
      const mine = await db.select().from(reviews).where(eq(reviews.userId, uid)).orderBy(desc(reviews.createdAt)).limit(100);
      const pending = await db
        .select({ deliveryId: deliveries.id, orderId: deliveries.orderId, orderRef: orders.ref, deliveryRef: deliveries.ref, recipientName: recipients.name, deliveredAt: deliveries.updatedAt })
        .from(deliveries)
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .leftJoin(recipients, eq(recipients.id, deliveries.recipientId))
        .where(and(eq(orders.userId, uid), eq(deliveries.state, "delivered"), notExists(db.select({ x: sql`1` }).from(reviews).where(eq(reviews.deliveryId, deliveries.id)))))
        .orderBy(desc(deliveries.updatedAt))
        .limit(20);
      return { reviews: mine.map(dto), pending: pending.map((p) => ({ ...p, deliveredAt: p.deliveredAt.toISOString() })) };
    },
  }),

  implement(listProductReviewsRoute, {
    tags: ["reviews", "catalog"],
    handler: async ({ db, input }) => {
      const [p] = await db.select({ id: products.id }).from(products).where(eq(products.slug, input.slug)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Product not found");
      // Published reviews of deliveries that contained this product (any variant).
      const hasProduct = db
        .select({ x: sql`1` })
        .from(orderItems)
        .innerJoin(productVariants, eq(productVariants.id, orderItems.variantId))
        .where(and(eq(orderItems.deliveryId, reviews.deliveryId), eq(productVariants.productId, p.id)));
      // Market isolation: a review only shows on the shop of the country the delivery went to.
      const inMarket = db.select({ x: sql`1` }).from(deliveries).where(and(eq(deliveries.id, reviews.deliveryId), eq(deliveries.countryCode, input.country)));
      const where = and(eq(reviews.state, "published"), sql`exists (${hasProduct})`, sql`exists (${inMarket})`);
      const [agg] = await db.select({ n: sql<number>`count(*)::int`, avg: sql<string | null>`avg(${reviews.rating})::text` }).from(reviews).where(where);
      const rows = await db
        .select({ r: reviews, name: users.name })
        .from(reviews)
        .innerJoin(users, eq(users.id, reviews.userId))
        .where(where)
        .orderBy(desc(reviews.createdAt))
        .limit(input.limit)
        .offset(input.offset);
      return {
        count: agg!.n,
        average: agg!.avg === null ? null : Math.round(Number(agg!.avg) * 10) / 10,
        reviews: rows.map(({ r, name }) => ({ id: r.id, rating: r.rating, comment: r.comment, authorName: name?.trim().split(/\s+/)[0] || null, createdAt: r.createdAt.toISOString() })),
      };
    },
  }),

  implement(listAdminReviewsRoute, {
    tags: ["reviews", "ops"],
    handler: async ({ db, input }) => {
      const ids = await db
        .select({ id: reviews.id })
        .from(reviews)
        .where(input.state ? eq(reviews.state, input.state) : undefined)
        .orderBy(desc(reviews.createdAt))
        .limit(input.limit)
        .offset(input.offset);
      return { reviews: await adminDtos(db as unknown as Db, ids.map((i) => i.id)) };
    },
  }),

  implement(moderateReviewRoute, {
    tags: ["reviews", "ops"],
    handler: async ({ db, principal, input }) => {
      const [cur] = await db.select().from(reviews).where(eq(reviews.id, input.id)).for("update");
      if (!cur) throw new ApiError(404, "not_found", "Review not found");
      const state = input.decision === "publish" ? "published" : "rejected";
      if (cur.state !== state) {
        await db
          .update(reviews)
          .set({ state, moderatedBy: principal!.type === "staff" ? principal!.id : null, moderatedAt: new Date(), moderationNote: input.note ?? null })
          .where(eq(reviews.id, cur.id));
      }
      const [out] = await adminDtos(db as unknown as Db, [cur.id]);
      return { review: out! };
    },
    audit: {
      action: "review.moderate",
      entityType: "review",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select({ state: reviews.state }).from(reviews).where(eq(reviews.id, input.id)).limit(1);
        return r ?? null;
      },
      skip: (b, o) => (b as { state: string } | null)?.state === o.review.state,
      after: (o, i) => ({ state: o.review.state, note: i.note ?? null }),
    },
  }),
];
