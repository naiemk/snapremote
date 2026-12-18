import {
  cancelSubscriptionRoute,
  createSubscriptionRoute,
  getOpsSubscriptionRoute,
  getSubscriptionRoute,
  listOpsSubscriptionsRoute,
  listSubscriptionsRoute,
  opsPauseSubscriptionRoute,
  opsResumeSubscriptionRoute,
  pauseSubscriptionRoute,
  resumeSubscriptionRoute,
  skipSubscriptionCycleRoute,
  updateSubscriptionRoute,
} from "@snapremote/schemas";
import type { Db } from "@snapremote/db";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import {
  cancelSubscription,
  createSubscription,
  getOps,
  getOwn,
  listOps,
  listOwn,
  pauseSubscription,
  resumeSubscription,
  skipNext,
  subscriptionDto,
  updateSubscription,
  opsResumeSubscription,
} from "../subscriptions/service.js";

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts can manage subscriptions");
  return p.id;
}
const pool = (db: unknown) => db as Db;

export const subscriptionRoutes: RouteImpl[] = [
  implement(createSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => {
      const { id, replayed } = await createSubscription(pool(db), userId(principal), input);
      return { subscription: await subscriptionDto(pool(db), id), replayed };
    },
    audit: { action: "subscription.create", entityType: "subscription", entityId: (_i, o) => o.subscription.id, after: (o) => ({ cadence: o.subscription.cadence, nextDate: o.subscription.nextDate }), skip: (_b, o) => o.replayed },
  }),
  implement(listSubscriptionsRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => ({ subscriptions: await listOwn(pool(db), userId(principal), input) }),
  }),
  implement(getSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => getOwn(pool(db), userId(principal), input.id),
  }),
  implement(updateSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => {
      const { id, ...patch } = input;
      await updateSubscription(pool(db), userId(principal), id, patch);
      return getOwn(pool(db), userId(principal), id);
    },
    audit: { action: "subscription.update", entityType: "subscription", entityId: (i) => i.id, after: (_o, i) => ({ items: i.items?.length, cadence: i.cadence }) },
  }),
  implement(skipSubscriptionCycleRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => {
      const { replayed } = await skipNext(pool(db), userId(principal), input.id, input.idempotencyKey);
      return { subscription: await getOwn(pool(db), userId(principal), input.id), replayed };
    },
    audit: { action: "subscription.skip", entityType: "subscription", entityId: (i) => i.id, skip: (_b, o) => o.replayed },
  }),
  implement(pauseSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => {
      await pauseSubscription(pool(db), input.id, userId(principal));
      return getOwn(pool(db), userId(principal), input.id);
    },
    audit: { action: "subscription.pause", entityType: "subscription", entityId: (i) => i.id },
  }),
  implement(resumeSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => {
      await resumeSubscription(pool(db), userId(principal), input.id);
      return getOwn(pool(db), userId(principal), input.id);
    },
    audit: { action: "subscription.resume", entityType: "subscription", entityId: (i) => i.id },
  }),
  implement(cancelSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, principal, input }) => {
      await cancelSubscription(pool(db), userId(principal), input.id);
      return getOwn(pool(db), userId(principal), input.id);
    },
    audit: { action: "subscription.cancel", entityType: "subscription", entityId: (i) => i.id },
  }),

  implement(listOpsSubscriptionsRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, input }) => ({ subscriptions: await listOps(pool(db), input) }),
  }),
  implement(getOpsSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, input }) => getOps(pool(db), input.id),
  }),
  implement(opsPauseSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, input }) => {
      await pauseSubscription(pool(db), input.id, undefined, input.reason);
      return getOps(pool(db), input.id);
    },
    audit: { action: "subscription.ops_pause", entityType: "subscription", entityId: (i) => i.id, after: (_o, i) => ({ reason: i.reason }) },
  }),
  implement(opsResumeSubscriptionRoute, {
    tags: ["subscriptions"],
    handler: async ({ db, input }) => {
      await opsResumeSubscription(pool(db), input.id);
      return getOps(pool(db), input.id);
    },
    audit: { action: "subscription.ops_resume", entityType: "subscription", entityId: (i) => i.id },
  }),
];
