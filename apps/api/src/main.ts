import { createDb } from "@snapremote/db";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { startWorker } from "./worker.js";

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const app = await buildApp({ db, logLevel: config.LOG_LEVEL });

const boss = config.ROLE.includes("worker") ? await startWorker(config.DATABASE_URL, app.log) : undefined;
if (config.ROLE.includes("api")) {
  await app.listen({ port: config.PORT, host: "0.0.0.0" });
}

async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await boss?.stop();
  await close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
