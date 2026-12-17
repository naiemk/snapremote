import { PgBoss } from "pg-boss";
import type { FastifyBaseLogger } from "fastify";

export const HEARTBEAT_QUEUE = "heartbeat";

export async function startWorker(databaseUrl: string, log: FastifyBaseLogger): Promise<PgBoss> {
  const boss = new PgBoss(databaseUrl);
  boss.on("error", (err) => log.error({ err }, "pg-boss error"));
  await boss.start();
  await boss.createQueue(HEARTBEAT_QUEUE);
  await boss.work(HEARTBEAT_QUEUE, async (jobs) => {
    log.info({ jobs: jobs.length }, "worker heartbeat");
  });
  await boss.schedule(HEARTBEAT_QUEUE, "* * * * *");
  return boss;
}
