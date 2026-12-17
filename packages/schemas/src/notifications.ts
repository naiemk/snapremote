import { z } from "zod";
import { localeSchema } from "./commerce.js";
import { defineRoute } from "./index.js"; // function declaration: safe under the index <-> area cycle

/** Mirrors packages/emails EMAIL_TEMPLATES (kept literal so schemas stays dependency-free). */
export const NOTIFICATION_TEMPLATES = [
  "order_confirmed",
  "payment_failed",
  "delivery_scheduled",
  "out_for_delivery",
  "delivered",
  "refund_issued",
  "recipient_confirm_address",
] as const;
export const notificationTemplateSchema = z.enum(NOTIFICATION_TEMPLATES);

export const outboxItemSchema = z.object({
  id: z.string().uuid(),
  channel: z.enum(["email", "sms"]),
  template: z.string(),
  toAddress: z.string(),
  locale: z.string(),
  payload: z.record(z.string(), z.unknown()),
  status: z.enum(["pending", "sent", "failed"]),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  runAfter: z.string().datetime(),
  sentAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type OutboxItem = z.infer<typeof outboxItemSchema>;

export const listNotificationsRoute = defineRoute({
  name: "list_notifications",
  method: "GET",
  path: "/v1/ops/notifications",
  input: z.object({
    status: z.enum(["pending", "sent", "failed"]).optional(),
    template: z.string().optional(),
    to: z.string().optional().describe("Substring match on the recipient address"),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({ items: z.array(outboxItemSchema), total: z.number().int() }),
  scope: "notifications:read",
});

export const resendNotificationRoute = defineRoute({
  name: "resend_notification",
  method: "POST",
  path: "/v1/ops/notifications/:id/resend",
  input: z.object({ id: z.string().uuid() }),
  output: outboxItemSchema,
  scope: "notifications:write",
});

export const previewNotificationRoute = defineRoute({
  name: "preview_notification",
  method: "GET",
  path: "/v1/ops/notifications/preview",
  input: z.object({ template: notificationTemplateSchema, locale: localeSchema.default("en") }),
  output: z.object({ subject: z.string(), html: z.string(), text: z.string(), dir: z.enum(["ltr", "rtl"]) }),
  scope: "notifications:read",
});
