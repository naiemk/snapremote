import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { anonymous, emailOTP, twoFactor } from "better-auth/plugins";
import { accounts, authRateLimits, sessions, twoFactors, users, verifications, type Db } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";
import type { AuditEntry } from "../audit.js";
import { consumeWindow } from "../rate-limit.js";
import { linkGuestAccount } from "./guest.js";
import type { EmailSender } from "./email.js";

const AUDITED_PATHS: Record<string, string> = {
  "/sign-in/email": "auth.sign_in",
  "/sign-in/email-otp": "auth.sign_in",
  "/two-factor/verify-totp": "auth.sign_in",
  "/two-factor/verify-backup-code": "auth.sign_in",
  "/two-factor/enable": "auth.two_factor_enable",
  "/two-factor/disable": "auth.two_factor_disable",
  "/sign-out": "auth.sign_out",
  // Google (social) sign-in completes on the provider callback
  "/callback/:id": "auth.sign_in",
  // ID-token sign-in creates the session directly (the redirect start creates none and is skipped)
  "/sign-in/social": "auth.sign_in",
  // guest checkout session
  "/sign-in/anonymous": "auth.sign_in",
};

export const GUEST_SESSION_DAYS = 7;
/**
 * Guest sessions per client IP per hour (env `ANON_SIGNINS_PER_IP_HOUR`). Generous: carrier NAT and office networks put many real
 * buyers behind one IP. Blocked attempts do not count (Better Auth only advances the window on allowed requests).
 */
export const ANONYMOUS_SIGN_INS_PER_IP_HOUR = 120;
export function anonymousSignInsPerIpHour(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.ANON_SIGNINS_PER_IP_HOUR);
  return Number.isInteger(n) && n > 0 ? n : ANONYMOUS_SIGN_INS_PER_IP_HOUR;
}

export interface AuthOptions {
  db: Db;
  secret: string;
  baseURL: string;
  email: EmailSender;
  /** Extra origins allowed for cookie-authenticated requests (back office, shop). */
  trustedOrigins?: string[];
  /** Better Auth rate limiting (on in production; tests may disable). */
  rateLimit: boolean;
  /** Receives auth events (sign-in, 2FA changes, password changes, sign-out). */
  onAudit: (entry: AuditEntry) => Promise<void>;
  /** Google sign-in for buyers; omitted = disabled. */
  google?: { clientId: string; clientSecret: string; redirectURI?: string };
}

/**
 * One Better Auth instance, two sign-in paths:
 * - buyers: email OTP (auto sign-up)
 * - staff: email + password, TOTP second factor; email OTP is refused for staff accounts.
 */
const OTP_SEND_PATHS = new Set(["/email-otp/send-verification-otp", "/email-otp/request-password-reset", "/forget-password/email-otp", "/request-password-reset", "/forget-password"]);
/** Tight cap per (email, client IP): an attacker cannot lock a buyer out, since other IPs keep their own budget. */
export const OTP_SENDS_PER_EMAIL_IP = 5;
export const OTP_WINDOW_MS = 60 * 60 * 1000;
/** Loose cap per email across all IPs: inbox flooding. */

export function createAuth({ db, secret, baseURL, email, trustedOrigins, rateLimit, onAudit, google }: AuthOptions) {
  const signingOut = new WeakMap<Request, { id: string; kind?: string }>();
  const resetting = new WeakMap<Request, { id: string; kind?: string }>();
  const audit = async (user: { id: string; kind?: string }, action: string, entityId: string) => {
    try {
      const type = user.kind === "staff" ? "staff" : "user";
      await onAudit({ actor: { type, id: user.id, email: null, roles: [], scopes: [] }, action, entityType: "user", entityId });
    } catch (err) {
      console.error("auth audit failed", action, err);
    }
  };
  return betterAuth({
    appName: "Khonevadeh",
    secret,
    baseURL,
    basePath: "/v1/auth",
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: users, session: sessions, account: accounts, verification: verifications, twoFactor: twoFactors, rateLimit: authRateLimits },
    }),
    advanced: {
      database: { generateId: "uuid" },
      // Explicit, not inferred: Secure whenever the public origin is https; never readable from script; no cross-site sends.
      useSecureCookies: baseURL.startsWith("https://"),
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
    },
    user: {
      additionalFields: {
        kind: { type: "string", input: false, defaultValue: "buyer" },
      },
    },
    // Google: buyers only. Linking to an existing buyer needs Google to report the email as verified (and the local email to be
    // verified, the Better Auth default); staff accounts are refused in databaseHooks.account.create below.
    socialProviders: google ? { google: { clientId: google.clientId, clientSecret: google.clientSecret, ...(google.redirectURI ? { redirectURI: google.redirectURI } : {}) } } : {},
    // Provider tokens are never used after sign-in; keep them encrypted at rest.
    account: { accountLinking: { enabled: true }, encryptOAuthTokens: true },
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 3,
        sendVerificationOTP: async ({ email: to, otp, type }) => {
          await email.sendOtp(to, otp, type);
        },
      }),
      twoFactor({ issuer: "Khonevadeh" }),
      // Guest checkout. The guest is a buyer (users.kind default); onLinkAccount runs when they later sign in with OTP or Google
      // in the same browser. Better Auth deletes the guest user afterwards: it owns nothing by then (a failure there is only logged).
      anonymous({
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          try {
            await linkGuestAccount(db, anonymousUser.user.id, newUser.user);
          } catch (err) {
            // Sign-in must still succeed; the guest user keeps its rows (so it is not deleted) and the email claim below still applies.
            console.error("guest link failed", err);
          }
        },
      }),
    ],
    rateLimit: {
      enabled: rateLimit,
      storage: "database",
      // Per client IP. Better Auth's default for OTP sends (3/min) is too tight behind carrier NAT, where many buyers share
      // one IP; the per (email, IP) cap below still bounds sends to any one address.
      customRules: {
        "/email-otp/send-verification-otp": { window: 60, max: 10 },
        "/sign-in/email-otp": { window: 60, max: 10 },
        "/sign-in/anonymous": { window: 60 * 60, max: anonymousSignInsPerIpHour() },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // A social sign-up must prove the address: Google reports email_verified. Email-OTP sign-up proves it by the code.
          before: async (user, ctx) => {
            const path = ctx?.path ?? "";
            if ((path === "/callback/:id" || path === "/sign-in/social") && !user.emailVerified) {
              throw new APIError("FORBIDDEN", { code: "email_not_verified", message: "Google has not verified this email address" });
            }
          },
        },
      },
      session: {
        create: {
          // Guest sessions live 7 days (Better Auth has no per-user-type TTL setting): a guest is a throwaway identity.
          before: async (session) => {
            const [u] = await db.select({ anon: users.isAnonymous }).from(users).where(eq(users.id, String(session.userId))).limit(1);
            if (!u?.anon) return;
            return { data: { ...session, expiresAt: new Date(Date.now() + GUEST_SESSION_DAYS * 86_400_000) } };
          },
        },
      },
      account: {
        create: {
          // Staff sign in with password + 2FA only: never link a social/OTP-less provider account to a staff user.
          before: async (acct) => {
            if (acct.providerId === "credential") return;
            const [u] = await db.select({ kind: users.kind }).from(users).where(eq(users.id, String(acct.userId))).limit(1);
            // A code makes the OAuth callback redirect to errorCallbackURL?error=... instead of a raw 403 page.
            if (u?.kind === "staff") throw new APIError("FORBIDDEN", { code: "staff_social_forbidden", message: "Staff sign in with password and two-factor code" });
          },
        },
        update: {
          // Covers change-password and both reset-password flows.
          after: async (acct) => {
            // bulk updates (later password resets) hand the hook a row count, not a row
            if (!acct || typeof acct !== "object" || !("password" in acct) || !acct.password) return;
            const userId = String(acct.userId);
            const [u] = await db.select({ kind: users.kind }).from(users).where(eq(users.id, userId)).limit(1);
            await audit({ id: userId, kind: u?.kind }, "auth.password_change", userId);
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = ctx.body as { email?: unknown; token?: unknown } | undefined;
        if (ctx.path === "/sign-out" && ctx.request) {
          // the session row is gone by the time the after hook runs; remember who is signing out
          const s = await getSessionFromCtx(ctx).catch(() => null);
          if (s) signingOut.set(ctx.request, s.user as { id: string; kind?: string });
        }
        // Code sends: cap per (email, IP). No per-email cap across IPs: any such cap lets an attacker lock a buyer out of OTP
        // sign-in, which is worse than bounded inbox flooding (5/h per IP, plus Better Auth's per-IP limiter). The IP is the one
        // the API resolved through trustProxy (app.ts overwrites x-forwarded-for with req.ip before calling the handler).
        if (rateLimit && OTP_SEND_PATHS.has(ctx.path) && typeof body?.email === "string") {
          const em = body.email.trim().toLowerCase();
          const ip = ctx.request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
          const tooMany = () => new APIError("TOO_MANY_REQUESTS", { message: "Too many codes requested for this email, try again later" });
          if (!(await consumeWindow(db, `otp-send:${em}:${ip}`, OTP_SENDS_PER_EMAIL_IP, OTP_WINDOW_MS))) throw tooMany();
        }
        const isEmailOtp = ctx.path.startsWith("/email-otp/") || ctx.path.startsWith("/sign-in/email-otp");
        const isReset = ctx.path.startsWith("/forget-password") || ctx.path.startsWith("/reset-password") || ctx.path.startsWith("/request-password-reset");
        const isSignIn = ctx.path === "/sign-in/email";
        if (!isEmailOtp && !isReset && !isSignIn) return;

        let u: { id: string; kind: string; archivedAt: Date | null } | undefined;
        // better-auth reads the reset token from the body or the query string (body first): check both
        const resetToken: unknown = body?.token ?? (ctx.query as Record<string, unknown> | undefined)?.token;
        if (typeof body?.email === "string") {
          [u] = await db
            .select({ id: users.id, kind: users.kind, archivedAt: users.archivedAt })
            .from(users)
            .where(eq(sql`lower(${users.email})`, body.email.toLowerCase()))
            .limit(1);
        } else if (isReset && typeof resetToken === "string") {
          const [v] = await db.select({ value: verifications.value }).from(verifications).where(eq(verifications.identifier, `reset-password:${resetToken}`)).limit(1);
          if (v) [u] = await db.select({ id: users.id, kind: users.kind, archivedAt: users.archivedAt }).from(users).where(eq(users.id, v.value)).limit(1);
        }
        if (u && (isReset || ctx.path === "/email-otp/reset-password")) resetting.set(ctx.request ?? (ctx as never), { id: u.id, kind: u.kind });
        if (u?.archivedAt) throw new APIError("FORBIDDEN", { message: "Account is disabled" });
        if (u?.kind === "staff" && (isEmailOtp || isReset)) {
          throw new APIError("FORBIDDEN", { message: "Staff sign in with password and two-factor code" });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        // The OAuth callback ends in a redirect, which Better Auth surfaces as a thrown APIError even on success: a new session
        // distinguishes a completed sign-in from a refused one.
        if (ctx.context.returned instanceof Error && !(ctx.path === "/callback/:id" && ctx.context.newSession)) return;
        if (ctx.path === "/email-otp/reset-password" || ctx.path === "/reset-password") {
          const who = resetting.get(ctx.request ?? (ctx as never));
          if (who) await audit(who, "auth.password_reset", who.id);
          return;
        }
        const action = AUDITED_PATHS[ctx.path];
        if (!action) return;
        const user = (ctx.context.newSession?.user ?? (ctx.request ? signingOut.get(ctx.request) : undefined) ?? ctx.context.session?.user ?? (await getSessionFromCtx(ctx).catch(() => null))?.user) as
          | { id: string; kind?: string }
          | undefined;
        if (!user) return;
        if (action === "auth.sign_in") {
          if (!ctx.context.newSession) return;
          // password step of a 2FA challenge: the session is dropped, the verify step is the sign-in
          if (ctx.path.startsWith("/sign-in/") && (ctx.context.newSession.user as { twoFactorEnabled?: boolean }).twoFactorEnabled) return;
          // enrolment confirmation by an already signed-in user is not a sign-in
          if (ctx.path.startsWith("/two-factor/") && (await getSessionFromCtx(ctx).catch(() => null))) return;
        }
        await audit(user, action, user.id);
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
