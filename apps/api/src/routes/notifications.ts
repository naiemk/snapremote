import { listNotificationsRoute, previewNotificationRoute, resendNotificationRoute, type OutboxItem } from "@snapremote/schemas";
import { isEmailTemplate, renderEmail, sampleData } from "@snapremote/emails";
import { notificationsOutbox } from "@snapremote/db";
import { and, count, desc, eq, ilike, sql } from "drizzle-orm";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";

type Row = typeof notificationsOutbox.$inferSelect;
export const toOutboxItem = (r: Row): OutboxItem => ({
  id: r.id,
  channel: r.channel as OutboxItem["channel"],
  template: r.template,
  toAddress: r.toAddress,
  locale: r.locale,
  payload: r.payload as Record<string, unknown>,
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
];
