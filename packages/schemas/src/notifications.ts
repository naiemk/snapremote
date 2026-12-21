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
  "subscription_policies_required",
] as const;
export const notificationTemplateSchema = z.enum(NOTIFICATION_TEMPLATES);
/** Emails a buyer cannot switch off: receipts, payment problems, refunds and the recipient's address link. */
export const ESSENTIAL_EMAIL_TEMPLATES: readonly string[] = ["order_confirmed", "payment_failed", "refund_issued", "recipient_confirm_address", "subscription_policies_required"];
export const isEssentialEmail = (channel: string, event: string): boolean => channel === "email" && ESSENTIAL_EMAIL_TEMPLATES.includes(event);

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

// ---- buyer web push + preferences (NTF-04) ----------------------------------------------------
export const NOTIFICATION_CHANNELS = ["email", "push"] as const;
export const notificationChannelSchema = z.enum(NOTIFICATION_CHANNELS);
export type NotificationChannel = z.infer<typeof notificationChannelSchema>;

/** Sent as the Idempotency-Key header over REST. */
const idempotencyKey = z.string().min(8).max(128).optional();

export const pushConfigSchema = z.object({ enabled: z.boolean(), publicKey: z.string().nullable() });

export const getPushConfigRoute = defineRoute({
  name: "get_push_config",
  method: "GET",
  path: "/v1/notifications/push/config",
  input: z.object({}),
  output: pushConfigSchema,
  scope: "public",
});

/** Public: which buyer sign-in methods are enabled (drives the shop sign-in UI). Under /v1/auth-config: /v1/auth/* belongs to Better Auth. */
export const getAuthConfigRoute = defineRoute({
  name: "get_auth_config",
  method: "GET",
  path: "/v1/auth-config",
  input: z.object({}),
  output: z.object({ google: z.boolean() }),
  scope: "public",
});

/** Push services we accept subscriptions for. A subscription endpoint is a URL our server POSTs to, so it must not be attacker-chosen (SSRF). */
const PUSH_HOSTS = ["fcm.googleapis.com", "web.push.apple.com"];
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".notify.windows.com"];
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const h = u.hostname.toLowerCase();
  return PUSH_HOSTS.includes(h) || PUSH_HOST_SUFFIXES.some((s) => h.endsWith(s) && h.length > s.length);
}
const pushEndpointSchema = z.string().url().max(2048).refine(isAllowedPushEndpoint, "endpoint must be an https URL on a known push service");

export const subscribePushRoute = defineRoute({
  name: "subscribe_push",
  method: "POST",
  path: "/v1/notifications/push/subscriptions",
  input: z.object({
    endpoint: pushEndpointSchema,
    keys: z.object({ p256dh: z.string().min(1).max(512), auth: z.string().min(1).max(512) }),
    userAgent: z.string().max(300).optional(),
    idempotencyKey,
  }),
  output: z.object({ id: z.string().uuid(), subscriptions: z.number().int() }),
  scope: "self",
});

export const unsubscribePushRoute = defineRoute({
  name: "unsubscribe_push",
  method: "POST",
  path: "/v1/notifications/push/unsubscribe",
  input: z.object({ endpoint: z.string().url().max(2048), idempotencyKey }),
  output: z.object({ removed: z.boolean(), subscriptions: z.number().int() }),
  scope: "self",
});

export const notificationPreferenceSchema = z.object({
  channel: notificationChannelSchema,
  event: notificationTemplateSchema,
  enabled: z.boolean(),
});
export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;

export const notificationPreferencesSchema = z.object({
  /** Every channel x event with defaults applied (all on). */
  preferences: z.array(notificationPreferenceSchema),
  pushSubscriptions: z.number().int(),
  pushEnabled: z.boolean(),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

export const getNotificationPreferencesRoute = defineRoute({
  name: "get_notification_preferences",
  method: "GET",
  path: "/v1/notifications/preferences",
  input: z.object({}),
  output: notificationPreferencesSchema,
  scope: "self",
});

export const updateNotificationPreferencesRoute = defineRoute({
  name: "update_notification_preferences",
  method: "PUT",
  path: "/v1/notifications/preferences",
  input: z.object({ preferences: z.array(notificationPreferenceSchema).min(1).max(64), idempotencyKey }),
  output: notificationPreferencesSchema,
  scope: "self",
});
