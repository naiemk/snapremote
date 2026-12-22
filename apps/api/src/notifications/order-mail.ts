import { and, asc, eq } from "drizzle-orm";
import { deliveries, orders, users } from "@snapremote/db";
import type { EmailLocale } from "@snapremote/emails";
import type { DbExec } from "../audit.js";
import { hashTrackingToken, newTrackingToken } from "../orders/service.js";
import { issueGuestClaimToken } from "../auth/guest.js";
import { consumeWindow } from "../rate-limit.js";
import type { Db } from "@snapremote/db";
import { enqueueNotification } from "./enqueue.js";

/** Guest receipt mails per receipt address per hour. */
export const RECEIPT_MAILS_PER_HOUR = 5;

const shopBase = () => (process.env.SHOP_BASE_URL ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:3100").replace(/\/$/, "");
const LOCALES = ["en", "sv", "fa", "tr"];

export interface OrderMailTarget {
  /** order.receiptEmail ?? the account email. The ONLY place that decision is made. */
  to: string;
  name: string;
  locale: EmailLocale;
  guest: boolean;
}

/** Who gets an order's buyer emails. Every buyer order email goes through this. Null when the order or owner is gone. */
export async function orderMailTarget(tx: DbExec, orderId: string): Promise<(OrderMailTarget & { ref: string; totalMinor: bigint; currency: string; hold: boolean }) | null> {
  const [r] = await tx
    .select({ receiptEmail: orders.receiptEmail, ref: orders.ref, totalMinor: orders.totalMinor, currency: orders.currency, hold: orders.complianceHold, email: users.email, uname: users.name, locale: users.locale, anon: users.isAnonymous })
    .from(orders)
    .innerJoin(users, eq(users.id, orders.userId))
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!r) return null;
  const to = r.receiptEmail ?? r.email;
  return {
    to,
    name: r.anon ? to.split("@")[0]! : (r.uname ?? r.email.split("@")[0]!),
    locale: (LOCALES.includes(r.locale) ? r.locale : "en") as EmailLocale,
    guest: r.anon,
    ref: r.ref,
    totalMinor: r.totalMinor,
    currency: r.currency,
    hold: r.hold,
  };
}

export const formatTotal = (minor: bigint, currency: string) => `${(Number(minor) / 100).toFixed(2)} ${currency}`;

/**
 * Payment confirmation, in the transaction that marked the order paid. A guest gets the public
 * tracking link (tokens are stored hashed, so a fresh one is issued for the first delivery) and an
 * invitation to create an account; a signed-in buyer gets the normal confirmation.
 */
export async function notifyOrderPaid(tx: DbExec, orderId: string): Promise<void> {
  const t = await orderMailTarget(tx, orderId);
  if (!t) return;
  const total = formatTotal(t.totalMinor, t.currency);
  if (!t.guest) {
    await enqueueNotification(tx, { type: "order_confirmed", to: t.to, locale: t.locale, data: { name: t.name, orderRef: t.ref, total, orderUrl: `${shopBase()}/orders/${orderId}` }, dedupeKey: `order_confirmed:${orderId}` });
    return;
  }
  if (!(await consumeWindow(tx as unknown as Db, `receipt-mail-send:${t.to.toLowerCase()}`, RECEIPT_MAILS_PER_HOUR, 3_600_000))) {
    console.warn(`ALERT receipt mail suppressed by rate limit (${RECEIPT_MAILS_PER_HOUR}/hour per address) for order ${orderId}`);
    return;
  }
  const [o] = await tx.select({ userId: orders.userId }).from(orders).where(eq(orders.id, orderId)).limit(1);
  const claimToken = await issueGuestClaimToken(tx, o!.userId, t.to);
  const [d] = await tx.select({ id: deliveries.id }).from(deliveries).where(eq(deliveries.orderId, orderId)).orderBy(asc(deliveries.createdAt)).limit(1);
  let trackingUrl = `${shopBase()}/orders`;
  if (d) {
    const token = newTrackingToken();
    await tx.update(deliveries).set({ trackingTokenHash: hashTrackingToken(token), updatedAt: new Date() }).where(and(eq(deliveries.id, d.id)));
    trackingUrl = `${shopBase()}/t/${token}`;
  }
  await enqueueNotification(tx, { type: "order_confirmed_guest", to: t.to, locale: t.locale, data: { name: t.name, orderRef: t.ref, total, trackingUrl, signInUrl: `${shopBase()}/account`, claimUrl: `${shopBase()}/claim/${claimToken}` }, dedupeKey: `order_confirmed:${orderId}` });
}
