import { EMAIL_DATA, type EmailData, type EmailLocale, type EmailTemplate } from "@snapremote/emails";
import { notificationsOutbox } from "@snapremote/db";
import type { DbExec } from "../audit.js";

export interface EnqueueNotification<T extends EmailTemplate = EmailTemplate> {
  type: T;
  /** Recipient email address. */
  to: string;
  locale: EmailLocale;
  data: EmailData<T>;
  /** Same key twice enqueues once (e.g. `order_confirmed:<orderId>`). */
  dedupeKey?: string;
  /** Do not send before this time. */
  runAfter?: Date;
}

/**
 * Queues an email by inserting into notifications_outbox using the CALLER'S transaction: if that
 * transaction rolls back, nothing is sent. Data is validated against the template here, so a bad
 * payload fails in the caller's transaction and not later in the drainer.
 * Returns the outbox id, or null when `dedupeKey` was already enqueued.
 */
export async function enqueueNotification<T extends EmailTemplate>(tx: DbExec, n: EnqueueNotification<T>): Promise<string | null> {
  const data = EMAIL_DATA[n.type].parse(n.data);
  const [row] = await tx
    .insert(notificationsOutbox)
    .values({
      channel: "email",
      template: n.type,
      toAddress: n.to,
      locale: n.locale,
      payload: data,
      dedupeKey: n.dedupeKey ?? null,
      ...(n.runAfter ? { runAfter: n.runAfter } : {}),
    })
    .onConflictDoNothing()
    .returning({ id: notificationsOutbox.id });
  return row?.id ?? null;
}
