import { sendNotification } from "web-push";
import { notificationPreferences, pushSubscriptions, users, type Db } from "@snapremote/db";
import { NOTIFICATION_CHANNELS, isAllowedPushEndpoint, NOTIFICATION_TEMPLATES, isEssentialEmail, type NotificationChannel, type NotificationPreference } from "@snapremote/schemas";
import { and, eq, sql } from "drizzle-orm";
import type { DbExec } from "../audit.js";

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}
/** Port over the web-push library so tests can mock the network call. send() rejects with `statusCode` set on HTTP errors. */
export interface PushSender {
  readonly publicKey: string;
  send(target: PushTarget, payload: PushPayload): Promise<void>;
}

export interface VapidEnv {
  VAPID_PUBLIC_KEY?: string | undefined;
  VAPID_PRIVATE_KEY?: string | undefined;
  VAPID_SUBJECT?: string | undefined;
}

/** Returns the VAPID public key when push is configured (all three vars set), else null: push is then disabled cleanly. */
export function vapidPublicKey(env: VapidEnv = process.env): string | null {
  return env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT ? env.VAPID_PUBLIC_KEY : null;
}

/** Builds the real sender from env, or null when VAPID is not configured. */
export function webPushSenderFromEnv(env: VapidEnv = process.env): PushSender | null {
  const publicKey = vapidPublicKey(env);
  if (!publicKey) return null;
  const details = { subject: env.VAPID_SUBJECT!, publicKey, privateKey: env.VAPID_PRIVATE_KEY! };
  return {
    publicKey,
    async send(target, payload) {
      if (!isAllowedPushEndpoint(target.endpoint)) throw new Error("push endpoint host is not allowed");
      await sendNotification({ endpoint: target.endpoint, keys: target.keys }, JSON.stringify(payload), { vapidDetails: details, TTL: 24 * 3600 });
    },
  };
}

const isGone = (err: unknown): boolean => {
  const s = (err as { statusCode?: number } | null)?.statusCode;
  return s === 404 || s === 410;
};

/** Effective preference: an explicit row wins, otherwise on. */
export async function isEnabled(db: DbExec, userId: string, channel: NotificationChannel, event: string): Promise<boolean> {
  const [row] = await db
    .select({ enabled: notificationPreferences.enabled })
    .from(notificationPreferences)
    .where(and(eq(notificationPreferences.userId, userId), eq(notificationPreferences.channel, channel), eq(notificationPreferences.event, event)))
    .limit(1);
  return isEssentialEmail(channel, event) || (row?.enabled ?? true);
}

export async function findUserIdByEmail(db: DbExec, email: string): Promise<string | null> {
  const [u] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = lower(${email})`).limit(1);
  return u?.id ?? null;
}

/** Full channel x event matrix with defaults (all on) overlaid by the user's explicit rows. */
export async function loadPreferences(db: DbExec, userId: string): Promise<NotificationPreference[]> {
  const rows = await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userId));
  const explicit = new Map(rows.map((r) => [`${r.channel}:${r.event}`, r.enabled]));
  return NOTIFICATION_CHANNELS.flatMap((channel) =>
    NOTIFICATION_TEMPLATES.map((event) => ({ channel, event, enabled: isEssentialEmail(channel, event) || (explicit.get(`${channel}:${event}`) ?? true) })),
  );
}

/**
 * Sends one push to every subscription of the user, if push is on for the event. Best effort: a
 * failure is logged and never throws (the email path must not depend on it). Endpoints that answer
 * 404/410 are expired and are deleted. Returns the number delivered.
 */
export async function sendPushToUser(
  db: Db,
  sender: PushSender,
  userId: string,
  event: string,
  payload: PushPayload,
  log?: { error: (o: object, m: string) => void },
): Promise<number> {
  if (!(await isEnabled(db, userId, "push", event))) return 0;
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  let delivered = 0;
  for (const s of subs) {
    // Defence in depth against rows written before the allowlist existed: never POST to a non-push host; drop the row.
    if (!isAllowedPushEndpoint(s.endpoint)) {
      log?.error({ subscription: s.id }, "web push: stored endpoint host not allowed, row deleted");
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
      continue;
    }
    try {
      await sender.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      delivered++;
    } catch (err) {
      if (isGone(err)) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
      else log?.error({ subscription: s.id, err: String((err as Error)?.message ?? err).slice(0, 200) }, "web push failed");
    }
  }
  return delivered;
}
