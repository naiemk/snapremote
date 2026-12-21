import { z } from "zod";

/** compose passes unset vars as ""; treat that as unset. */
const blank = (v: unknown) => (v === "" ? undefined : v);

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  ROLE: z
    .string()
    .default("api")
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(["api", "worker"])).min(1)),
  LOG_LEVEL: z.string().default("info"),
  NODE_ENV: z.string().default("development"),
  /** Better Auth signing secret. Required (32+ chars) in production; a fixed dev value otherwise. */
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  /** Public origin of the API, used by Better Auth for cookies and origin checks. */
  PUBLIC_BASE_URL: z.string().url().optional(),
  TRUSTED_ORIGINS: z
    .string()
    .default("")
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),
  /** "1" enables dev conveniences: dev secret/base URL fallbacks, console email sender. Never set in production. */
  DEV_MODE: z.string().optional().transform((v) => v === "1"),
  /** "1" mounts GET /v1/dev/mailbox (returns the latest OTP per email). Dev box only. */
  DEV_MAILBOX: z.string().optional().transform((v) => v === "1"),
  /** Secret for GET /v1/dev/mailbox (header x-dev-mailbox-token, 32+ chars). Required when DEV_MAILBOX=1. */
  DEV_MAILBOX_TOKEN: z.preprocess(blank, z.string().min(32).optional()),
  /** Fake payment rails (fake card, fake chain, /simulate): off (default), allowlist (only FAKE_RAIL_EMAILS buyers) or all (localhost only). */
  FAKE_RAILS: z.preprocess(blank, z.enum(["off", "allowlist", "all"]).default("off")),
  /** Comma-separated buyer emails allowed on the fake rails in allowlist mode; "*@domain" matches a whole domain. */
  FAKE_RAIL_EMAILS: z
    .string()
    .default("")
    .transform((s) => s.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)),
  /** Secret the fake rail webhooks must present (32+ chars). Required when FAKE_RAILS is not off. */
  FAKE_WEBHOOK_SECRET: z.preprocess(blank, z.string().min(32).optional()),
  /** Largest single wallet top-up, in minor units of the wallet currency (no per-currency caps). */
  WALLET_TOPUP_MAX_MINOR: z.preprocess(blank, z.coerce.number().int().positive().default(50000)),
  /** SMTP connection URL for outbound email, e.g. smtps://user:pass@host:465, or direct:// to deliver to each
   *  recipient's MX on port 25. Required unless DEV_MODE=1. */
  SMTP_URL: z.preprocess(blank, z.string().min(1).optional()),
  SMTP_FROM: z.preprocess(blank, z.string().min(1).default("SnapRemote <no-reply@localhost>")),
  /** EHLO name for direct:// delivery (match the sending IP's reverse DNS). */
  SMTP_HELO: z.preprocess(blank, z.string().min(1).optional()),
  /** DKIM signing: all three or none. The key file is a PEM private key. */
  SMTP_DKIM_DOMAIN: z.preprocess(blank, z.string().min(1).optional()),
  SMTP_DKIM_SELECTOR: z.preprocess(blank, z.string().min(1).optional()),
  SMTP_DKIM_KEY_PATH: z.preprocess(blank, z.string().min(1).optional()),
  /** Fastify trustProxy: "true"/"false", a hop count (e.g. 1), or a CIDR/IP list. Default false. */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v): boolean | number | string => {
      const t = v?.trim();
      if (!t || t === "false" || t === "0") return false;
      if (t === "true") return true;
      return /^\d+$/.test(t) ? Number(t) : t;
    }),
  /** PayPal REST app credentials. Required (all three) unless DEV_MODE=1, where the fake payment rail is used when unset. */
  PAYPAL_CLIENT_ID: z.string().min(1).optional(),
  PAYPAL_CLIENT_SECRET: z.string().min(1).optional(),
  /** The webhook id PayPal assigns when you register POST /v1/webhooks/paypal; used to verify signatures. */
  PAYPAL_WEBHOOK_ID: z.string().min(1).optional(),
  PAYPAL_ENV: z.enum(["sandbox", "live"]).default("sandbox"),
  PAYPAL_RETURN_URL: z.string().url().optional(),
  PAYPAL_CANCEL_URL: z.string().url().optional(),
  /** Where uploaded images and their renditions are stored. Read from the environment at use (see media.ts). */
  UPLOAD_DIR: z.string().default("/data/uploads"),
  /** Web Push (VAPID). All three must be set to enable push; otherwise it is disabled. Read at use (see notifications/push.ts). */
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(1).optional(),
  /** Google sign-in for buyers. Both or neither (blank = unset). Redirect URI: ${PUBLIC_BASE_URL}/v1/auth/callback/google. */
  GOOGLE_CLIENT_ID: z.preprocess(blank, z.string().min(1).optional()),
  GOOGLE_CLIENT_SECRET: z.preprocess(blank, z.string().min(1).optional()),
  /** Override the OAuth callback, e.g. https://<shop host>/v1/auth/callback/google so the state cookie (set via the shop's /v1 proxy) is on the same host. */
  GOOGLE_REDIRECT_URI: z.preprocess(blank, z.string().url().optional()),
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
});

export type Config = z.infer<typeof envSchema>;

export const DEV_AUTH_SECRET = "dev-only-secret-change-me-0123456789abcdef";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const c = envSchema.parse(env);
  if (!c.DEV_MODE) {
    const missing = (["BETTER_AUTH_SECRET", "PUBLIC_BASE_URL", "SMTP_URL"] as const).filter((k) => !c[k]);
    if (missing.length) throw new Error(`${missing.join(", ")} required unless DEV_MODE=1`);
    const paypal = (["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_WEBHOOK_ID"] as const).filter((k) => !c[k]);
    if (paypal.length) throw new Error(`${paypal.join(", ")} required unless DEV_MODE=1`);
  }
  if (Boolean(c.GOOGLE_CLIENT_ID) !== Boolean(c.GOOGLE_CLIENT_SECRET)) throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together");
  if (c.GOOGLE_REDIRECT_URI) {
    const r = new URL(c.GOOGLE_REDIRECT_URI);
    if (r.pathname !== "/v1/auth/callback/google") throw new Error("GOOGLE_REDIRECT_URI must end in /v1/auth/callback/google");
    if (!c.DEV_MODE && !c.TRUSTED_ORIGINS.includes(r.origin)) throw new Error("GOOGLE_REDIRECT_URI origin must be in TRUSTED_ORIGINS");
  } else if (c.GOOGLE_CLIENT_ID && !c.DEV_MODE) {
    // The shop starts sign-in through its /v1 proxy, so the state cookie is on the shop host; the callback must come back there.
    throw new Error("GOOGLE_REDIRECT_URI (https://<shop host>/v1/auth/callback/google) is required with Google sign-in unless DEV_MODE=1");
  }
  if (c.DEV_MAILBOX && !c.DEV_MAILBOX_TOKEN) throw new Error("DEV_MAILBOX_TOKEN (32+ chars) is required when DEV_MAILBOX=1");
  if (c.FAKE_RAILS !== "off" && !c.FAKE_WEBHOOK_SECRET) throw new Error("FAKE_WEBHOOK_SECRET (32+ chars) is required when FAKE_RAILS is not off");
  if (c.FAKE_RAILS === "all") {
    const host = c.PUBLIC_BASE_URL ? new URL(c.PUBLIC_BASE_URL).hostname : c.DEV_MODE ? "localhost" : "";
    if (host !== "localhost" && host !== "127.0.0.1") throw new Error("FAKE_RAILS=all is only allowed when PUBLIC_BASE_URL is localhost or 127.0.0.1");
  }
  return c;
}
