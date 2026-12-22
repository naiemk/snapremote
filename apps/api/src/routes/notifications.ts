import {
  getNotificationPreferencesRoute,
  getPushConfigRoute,
  getAuthConfigRoute,
  listNotificationsRoute,
  previewNotificationRoute,
  resendNotificationRoute,
  subscribePushRoute,
  unsubscribePushRoute,
  updateNotificationPreferencesRoute,
  isEssentialEmail,
  type NotificationPreferences,
  type OutboxItem,
} from "@snapremote/schemas";
import { isEmailTemplate, renderEmail, sampleData } from "@snapremote/emails";
import { notificationPreferences, notificationsOutbox, pushSubscriptions, type Db } from "@snapremote/db";
import { and, count, desc, eq, ilike, sql } from "drizzle-orm";
import { googleEnabled } from "../auth/providers.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import type { Principal } from "../auth/principal.js";
import { loadPreferences, vapidPublicKey } from "../notifications/push.js";

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts have notification preferences");
  return p.id;
}
const pool = (db: unknown) => db as Db;
const countSubs = async (db: Db, uid: string) => (await db.select({ n: count() }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, uid)))[0]?.n ?? 0;
async function prefsDto(db: Db, uid: string): Promise<NotificationPreferences> {
  return { preferences: await loadPreferences(db, uid), pushSubscriptions: await countSubs(db, uid), pushEnabled: vapidPublicKey() !== null };
}

type Row = typeof notificationsOutbox.$inferSelect;
/** Claim and tracking links are bearer secrets: never shown through the staff or notifications API. */
const maskLinks = (p: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...p };
  for (const k of ["claimUrl", "trackingUrl"]) if (k in out) out[k] = "[redacted]";
  return out;
};

export const toOutboxItem = (r: Row): OutboxItem => ({
  id: r.id,
  channel: r.channel as OutboxItem["channel"],
  template: r.template,
  toAddress: r.toAddress,
  locale: r.locale,
  payload: maskLinks(r.payload as Record<string, unknown>),
  status: r.status,
  attempts: r.attempts,
  lastError: r.lastError,
  runAfter: r.runAfter.toISOString(),
  sentAt: r.sentAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

export const notificationRoutes: RouteImpl[] = [
  implement(listNotificationsRoute, {
    tags: ["notifications"],
    handler: async ({ db, input }) => {
      const where = and(
        input.status ? eq(notificationsOutbox.status, input.status) : undefined,
        input.template ? eq(notificationsOutbox.template, input.template) : undefined,
        input.to ? ilike(notificationsOutbox.toAddress, `%${input.to.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
      );
      const items = await db.select().from(notificationsOutbox).where(where).orderBy(desc(notificationsOutbox.createdAt)).limit(input.limit).offset(input.offset);
      const [c] = await db.select({ n: count() }).from(notificationsOutbox).where(where);
      return { items: items.map(toOutboxItem), total: c?.n ?? 0 };
    },
  }),

  implement(resendNotificationRoute, {
    tags: ["notifications"],
    handler: async ({ db, input }) => {
      const [row] = await db
        .update(notificationsOutbox)
        .set({ status: "pending", attempts: 0, lastError: null, sentAt: null, runAfter: sql`now()` })
        .where(eq(notificationsOutbox.id, input.id))
        .returning();
      if (!row) throw new ApiError(404, "not_found", "Notification not found");
      return toOutboxItem(row);
    },
    audit: {
      action: "notification.resend",
      entityType: "notification",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select().from(notificationsOutbox).where(eq(notificationsOutbox.id, input.id)).limit(1);
        return r ? { status: r.status, attempts: r.attempts, sentAt: r.sentAt } : null;
      },
      after: (o) => ({ status: o.status, template: o.template, toAddress: o.toAddress }),
    },
  }),

  implement(previewNotificationRoute, {
    tags: ["notifications"],
    handler: async ({ input }) => {
      if (!isEmailTemplate(input.template)) throw new ApiError(400, "unknown_template", "Unknown template");
      return renderEmail(input.template, input.locale, sampleData(input.template, input.locale) as never);
    },
  }),

  implement(getAuthConfigRoute, {
    tags: ["auth"],
    handler: async () => ({ google: googleEnabled() }),
  }),

  implement(getPushConfigRoute, {
    tags: ["notifications"],
    handler: async () => {
      const publicKey = vapidPublicKey();
      return { enabled: publicKey !== null, publicKey };
    },
  }),

  implement(subscribePushRoute, {
    tags: ["notifications"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      if (!vapidPublicKey()) throw new ApiError(409, "push_disabled", "Web push is not enabled on this server");
      // Upsert by endpoint: replaying the same request (or re-subscribing a browser) is a no-op. An endpoint owned by another user is never reassigned.
      const [row] = await pool(db)
        .insert(pushSubscriptions)
        .values({ userId: uid, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: input.userAgent ?? null })
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: input.userAgent ?? null }, setWhere: eq(pushSubscriptions.userId, uid) })
        .returning({ id: pushSubscriptions.id });
      if (!row) throw new ApiError(409, "endpoint_in_use", "This push endpoint is registered to another account");
      return { id: row.id, subscriptions: await countSubs(pool(db), uid) };
    },
    audit: { action: "push.subscribe", entityType: "push_subscription", entityId: (_i, o) => o.id, after: (o) => ({ subscriptions: o.subscriptions }) },
  }),

  implement(unsubscribePushRoute, {
    tags: ["notifications"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      const gone = await pool(db).delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, uid), eq(pushSubscriptions.endpoint, input.endpoint))).returning({ id: pushSubscriptions.id });
      return { removed: gone.length > 0, subscriptions: await countSubs(pool(db), uid) };
    },
    audit: { action: "push.unsubscribe", entityType: "push_subscription", entityId: (i) => i.endpoint.slice(0, 80), after: (o) => ({ removed: o.removed }), skip: (_b, o) => !o.removed },
  }),

  implement(getNotificationPreferencesRoute, {
    tags: ["notifications"],
    handler: async ({ db, principal }) => prefsDto(pool(db), userId(principal)),
  }),

  implement(updateNotificationPreferencesRoute, {
    tags: ["notifications"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      // Last write wins per (channel, event) within one request.
      const dedup = new Map(input.preferences.map((p) => [`${p.channel}:${p.event}`, p]));
      for (const p of dedup.values())
        if (!p.enabled && isEssentialEmail(p.channel, p.event)) throw new ApiError(400, "essential_notification", `Email for ${p.event} cannot be turned off`);
      for (const p of dedup.values()) {
        await pool(db)
          .insert(notificationPreferences)
          .values({ userId: uid, channel: p.channel, event: p.event, enabled: p.enabled })
          .onConflictDoUpdate({ target: [notificationPreferences.userId, notificationPreferences.channel, notificationPreferences.event], set: { enabled: p.enabled, updatedAt: sql`now()` } });
      }
      return prefsDto(pool(db), uid);
    },
    audit: {
      action: "notification_preferences.update",
      entityType: "notification_preferences",
      entityId: (_i, _o) => null,
      after: (o) => ({ disabled: o.preferences.filter((p) => !p.enabled).map((p) => `${p.channel}:${p.event}`) }),
    },
  }),
];
