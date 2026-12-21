import { createDb } from "@snapremote/db";
import { buildApp } from "./app.js";
import { DEV_AUTH_SECRET, loadConfig } from "./config.js";
import { readFileSync } from "node:fs";
import { DevEmailSender, DevMailbox, SinkingEmailSender, SmtpEmailSender, type DkimOptions, type EmailSender, type MailSender } from "./auth/email.js";
import { seedBootstrapAdmin } from "./seed.js";
import { railsFromEnv } from "./payments/rails.js";
import { startWorker } from "./worker.js";

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const mailbox = new DevMailbox();
const dkimParts = [config.SMTP_DKIM_DOMAIN, config.SMTP_DKIM_SELECTOR, config.SMTP_DKIM_KEY_PATH];
if (dkimParts.some(Boolean) && !dkimParts.every(Boolean)) throw new Error("set SMTP_DKIM_DOMAIN, SMTP_DKIM_SELECTOR and SMTP_DKIM_KEY_PATH together");
const dkim: DkimOptions | undefined =
  config.SMTP_DKIM_DOMAIN && config.SMTP_DKIM_SELECTOR && config.SMTP_DKIM_KEY_PATH
    ? { domainName: config.SMTP_DKIM_DOMAIN, keySelector: config.SMTP_DKIM_SELECTOR, privateKey: readFileSync(config.SMTP_DKIM_KEY_PATH, "utf8") }
    : undefined;
const realSmtp = config.SMTP_URL ? new SmtpEmailSender(config.SMTP_URL, config.SMTP_FROM, { helo: config.SMTP_HELO, dkim }) : undefined;
// Reserved test domains (e2e users) never leave the box: they land in the dev mailbox.
const smtp = realSmtp ? new SinkingEmailSender(realSmtp, new DevEmailSender(mailbox, { info: () => {} })) : undefined;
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
  google: config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET ? { clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET, redirectURI: config.GOOGLE_REDIRECT_URI } : undefined,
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
