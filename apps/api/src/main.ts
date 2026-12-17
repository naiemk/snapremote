import { createDb } from "@snapremote/db";
import { buildApp } from "./app.js";
import { DEV_AUTH_SECRET, loadConfig } from "./config.js";
import { SmtpEmailSender } from "./auth/email.js";
import { seedBootstrapAdmin } from "./seed.js";
import { startWorker } from "./worker.js";

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const app = await buildApp({
  db,
  logLevel: config.LOG_LEVEL,
  devMode: config.DEV_MODE,
  devMailbox: config.DEV_MAILBOX,
  authSecret: config.BETTER_AUTH_SECRET ?? (config.DEV_MODE ? DEV_AUTH_SECRET : undefined),
  baseUrl: config.PUBLIC_BASE_URL ?? (config.DEV_MODE ? `http://localhost:${config.PORT}` : undefined),
  emailSender: config.SMTP_URL ? new SmtpEmailSender(config.SMTP_URL, config.SMTP_FROM) : undefined,
  trustedOrigins: config.TRUSTED_ORIGINS,
  trustProxy: config.TRUST_PROXY,
});
if (config.BOOTSTRAP_ADMIN_EMAIL && config.BOOTSTRAP_ADMIN_PASSWORD) {
  const r = await seedBootstrapAdmin(db, config.BOOTSTRAP_ADMIN_EMAIL, config.BOOTSTRAP_ADMIN_PASSWORD, app.log);
  app.log.info({ result: r }, "bootstrap admin");
}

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
