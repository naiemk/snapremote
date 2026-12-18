import { z } from "zod";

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
  /** SMTP connection URL for outbound email, e.g. smtps://user:pass@host:465. Required unless DEV_MODE=1. */
  SMTP_URL: z.string().min(1).optional(),
  SMTP_FROM: z.string().min(1).default("SnapRemote <no-reply@localhost>"),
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
  return c;
}
