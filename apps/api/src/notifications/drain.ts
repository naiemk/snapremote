import { EMAIL_DATA, isEmailTemplate, renderEmail, type EmailLocale } from "@snapremote/emails";
import { notificationsOutbox, type Db } from "@snapremote/db";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import type { MailSender } from "../auth/email.js";

export const MAX_ATTEMPTS = 5;
/** Delay before retry n (1-based): 30s, 60s, 120s, 240s. */
export const backoffMs = (attempt: number): number => 30_000 * 2 ** (attempt - 1);

export interface DrainOptions {
  maxAttempts?: number;
  batch?: number;
  backoff?: (attempt: number) => number;
  log?: { error: (o: object, m: string) => void };
}
export interface DrainResult {
  sent: number;
  retried: number;
  failed: number;
}

const LOCALES = ["en", "sv", "fa", "tr"];

/**
 * Sends due email rows. Each row is handled in its own transaction that locks it with
 * FOR UPDATE SKIP LOCKED, so concurrent drainers never pick the same row and a committed row is
 * never sent again. A crash between the SMTP call and the commit re-sends that one row
 * (at-least-once; never twice on the happy path).
 */
export async function drainOutbox(db: Db, sender: MailSender, opts: DrainOptions = {}): Promise<DrainResult> {
  const { maxAttempts = MAX_ATTEMPTS, batch = 50, backoff = backoffMs, log } = opts;
  const out: DrainResult = { sent: 0, retried: 0, failed: 0 };
  for (let i = 0; i < batch; i++) {
    const handled = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(notificationsOutbox)
        .where(and(eq(notificationsOutbox.status, "pending"), eq(notificationsOutbox.channel, "email"), lte(notificationsOutbox.runAfter, sql`now()`)))
        .orderBy(asc(notificationsOutbox.runAfter), asc(notificationsOutbox.createdAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return false;
      try {
        if (!isEmailTemplate(row.template)) throw new Error(`unknown template ${row.template}`);
        const locale = (LOCALES.includes(row.locale) ? row.locale : "en") as EmailLocale;
        const data = EMAIL_DATA[row.template].parse(row.payload);
        const mail = renderEmail(row.template, locale, data as never);
        await sender.sendMail({ to: row.toAddress, subject: mail.subject, html: mail.html, text: mail.text, dir: mail.dir });
        await tx.update(notificationsOutbox).set({ status: "sent", sentAt: new Date(), attempts: row.attempts + 1, lastError: null }).where(eq(notificationsOutbox.id, row.id));
        out.sent++;
      } catch (err) {
        const attempts = row.attempts + 1;
        const message = String((err as Error)?.message ?? err).slice(0, 500);
        const terminal = attempts >= maxAttempts;
        log?.error({ id: row.id, attempts, err: message }, "notification send failed");
        await tx
          .update(notificationsOutbox)
          .set({ attempts, lastError: message, status: terminal ? "failed" : "pending", runAfter: terminal ? row.runAfter : new Date(Date.now() + backoff(attempts)) })
          .where(eq(notificationsOutbox.id, row.id));
        if (terminal) out.failed++;
        else out.retried++;
      }
      return true;
    });
    if (!handled) break;
  }
  return out;
}
