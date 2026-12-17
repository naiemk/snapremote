import { PgBoss } from "pg-boss";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "@snapremote/db";
import type { MailSender } from "./auth/email.js";
import { drainOutbox } from "./notifications/drain.js";

export const HEARTBEAT_QUEUE = "heartbeat";
export const NOTIFICATIONS_DRAIN_QUEUE = "notifications-drain";

export interface WorkerDeps {
  databaseUrl: string;
  log: FastifyBaseLogger;
  db: Db;
  mail: MailSender;
}

export async function startWorker({ databaseUrl, log, db, mail }: WorkerDeps): Promise<PgBoss> {
  const boss = new PgBoss(databaseUrl);
  boss.on("error", (err) => log.error({ err }, "pg-boss error"));
  await boss.start();
  await boss.createQueue(HEARTBEAT_QUEUE);
  await boss.work(HEARTBEAT_QUEUE, async (jobs) => {
    log.info({ jobs: jobs.length }, "worker heartbeat");
  });
  await boss.schedule(HEARTBEAT_QUEUE, "* * * * *");
  // Outbox drain: every minute from pg-boss cron. Rows are locked per row, so overlapping runs are safe.
  await boss.createQueue(NOTIFICATIONS_DRAIN_QUEUE);
  await boss.work(NOTIFICATIONS_DRAIN_QUEUE, async () => {
    const r = await drainOutbox(db, mail, { log });
    if (r.sent || r.retried || r.failed) log.info(r, "notifications drained");
  });
  await boss.schedule(NOTIFICATIONS_DRAIN_QUEUE, "* * * * *");
  return boss;
}
