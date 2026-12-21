import { createDb } from "@snapremote/db";
import { buildApp } from "./app.js";
import { DEV_AUTH_SECRET, loadConfig } from "./config.js";
import { DevEmailSender, DevMailbox, SmtpEmailSender, type EmailSender, type MailSender } from "./auth/email.js";
import { seedBootstrapAdmin } from "./seed.js";
import { railsFromEnv } from "./payments/rails.js";
import { startWorker } from "./worker.js";

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const mailbox = new DevMailbox();
const smtp = config.SMTP_URL ? new SmtpEmailSender(config.SMTP_URL, config.SMTP_FROM) : undefined;
const app = await buildApp({
  db,
  logLevel: config.LOG_LEVEL,
  devMode: config.DEV_MODE,
  devMailbox: config.DEV_MAILBOX,
  devMailboxToken: config.DEV_MAILBOX_TOKEN,
  fakeRails: config.FAKE_RAILS,
  fakeRailEmails: config.FAKE_RAIL_EMAILS,
  fakeWebhookSecret: config.FAKE_WEBHOOK_SECRET,
  walletTopupMaxMinor: config.WALLET_TOPUP_MAX_MINOR,
  authSecret: config.BETTER_AUTH_SECRET ?? (config.DEV_MODE ? DEV_AUTH_SECRET : undefined),
  baseUrl: config.PUBLIC_BASE_URL ?? (config.DEV_MODE ? `http://localhost:${config.PORT}` : undefined),
  emailSender: smtp,
  mailbox,
  trustedOrigins: config.TRUSTED_ORIGINS,
  trustProxy: config.TRUST_PROXY,
  rails: railsFromEnv({ ...process.env, PAYPAL_ENV: config.PAYPAL_ENV }, { allowFake: config.FAKE_RAILS !== "off", dual: config.FAKE_RAILS === "allowlist", fakeWebhookSecret: config.FAKE_WEBHOOK_SECRET }),
});
if (config.BOOTSTRAP_ADMIN_EMAIL && config.BOOTSTRAP_ADMIN_PASSWORD) {
  const r = await seedBootstrapAdmin(db, config.BOOTSTRAP_ADMIN_EMAIL, config.BOOTSTRAP_ADMIN_PASSWORD, app.log);
  app.log.info({ result: r }, "bootstrap admin");
}

// Without SMTP (dev mode) mail goes to the dev mailbox shared with the API in this process.
const mail: EmailSender & MailSender = smtp ?? new DevEmailSender(mailbox, app.log);
const boss = config.ROLE.includes("worker") ? await startWorker({ databaseUrl: config.DATABASE_URL, log: app.log, db, mail }) : undefined;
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
