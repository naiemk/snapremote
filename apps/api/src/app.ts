import swagger from "@fastify/swagger";
import { consumeWindow } from "./rate-limit.js";
import { sql } from "drizzle-orm";
import { REQUESTS_RATE_MAX, REQUESTS_RATE_WINDOW_MS, healthRoute, problemSchema } from "@snapremote/schemas";
import type { Db } from "@snapremote/db";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { recordAudit } from "./audit.js";
import { DEV_AUTH_SECRET } from "./config.js";
import { createAuth } from "./auth/auth.js";
import { configureAuthProviders } from "./auth/providers.js";
import { DevEmailSender, DevMailbox, type EmailSender } from "./auth/email.js";
import { resolvePrincipal } from "./auth/principal.js";
import { ApiError, registerErrorHandlers } from "./errors.js";
import { registerMcp } from "./mcp.js";
import { redactMcpUrl } from "./redact-url.js";
import { registerMediaHttp } from "./media-http.js";
import { registerTiles } from "./tiles.js";
import { enabledCountries } from "./routes/recipients.js";
import { registerRestRoutes } from "./registry.js";
import { routeImpls } from "./routes/index.js";
import { configureAnalytics } from "./analytics/service.js";
import { configureRails, getRails, railsFromEnv, type FakeRailsMode, type Rails } from "./payments/rails.js";
import { timingSafeEqual, createHash } from "node:crypto";
import { registerPaymentWebhooks } from "./payments/webhook.js";

export interface AppDeps {
  db: Db;
  logLevel?: string;
  /** Dev conveniences (dev secret/base URL, console email sender). Off by default. */
  devMode?: boolean;
  /** Mount GET /v1/dev/mailbox. Off by default; only for the dev box. Also needs devMailboxToken. */
  devMailbox?: boolean;
  /** Secret (32+ chars) every dev mailbox request must send in x-dev-mailbox-token. */
  devMailboxToken?: string;
  /** Fake payment rails: off | allowlist | all. Default: "all" under devMode (tests, local dev), else "off". main.ts passes FAKE_RAILS. */
  fakeRails?: FakeRailsMode;
  /** Buyer emails ("*@domain" allowed) that may use the fake rails in allowlist mode. */
  fakeRailEmails?: string[];
  /** Secret the fake rail webhooks must present. */
  fakeWebhookSecret?: string;
  /** Largest single wallet top-up in minor units. Default 50000. */
  walletTopupMaxMinor?: number;
  /** Better Auth rate limiting. On by default; tests may turn it off. */
  rateLimit?: boolean;
  /** Fastify trustProxy: true, hop count, or CIDR list. Set to the gateway hop count so req.ip is the real client. */
  trustProxy?: boolean | number | string;
  /** Required unless devMode. */
  authSecret?: string;
  /** Public origin, e.g. https://api.example.com. Required unless devMode. */
  baseUrl?: string;
  trustedOrigins?: string[];
  /** Required unless devMode (then defaults to a sender that logs the OTP and keeps it in the dev mailbox). */
  emailSender?: EmailSender;
  /** Dev mailbox to share with a worker running in the same process. */
  mailbox?: DevMailbox;
  /** Payment rails. Default: PayPal when PAYPAL_CLIENT_ID is set, else the fake rail. */
  rails?: Rails;
  /** Google sign-in credentials; omitted = Google sign-in disabled. */
  google?: { clientId: string; clientSecret: string; redirectURI?: string };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Only a well-formed UUID from the client is trusted as a request id; anything else (log injection, huge values) is replaced. */
export function safeRequestId(h: string | string[] | undefined): string {
  return typeof h === "string" && UUID_RE.test(h) ? h : crypto.randomUUID();
}

export async function buildApp({
  db,
  logLevel = "info",
  devMode = false,
  devMailbox = false,
  devMailboxToken,
  fakeRails = devMode ? "all" : "off",
  fakeRailEmails = [],
  fakeWebhookSecret,
  walletTopupMaxMinor = 50_000,
  rateLimit = true,
  trustProxy = false,
  authSecret = devMode ? DEV_AUTH_SECRET : undefined,
  baseUrl = devMode ? "http://localhost:3000" : undefined,
  trustedOrigins,
  emailSender,
  mailbox = new DevMailbox(),
  rails,
  google,
}: AppDeps): Promise<FastifyInstance> {
  if (!authSecret || !baseUrl) throw new Error("authSecret and baseUrl are required unless devMode");
  if (!emailSender && !devMode) throw new Error("emailSender is required unless devMode");
  if (devMailbox && (!devMailboxToken || devMailboxToken.length < 32)) throw new Error("devMailboxToken (32+ chars) is required when devMailbox is on");
  if (fakeRails === "all") {
    const host = new URL(baseUrl).hostname;
    if (host !== "localhost" && host !== "127.0.0.1") throw new Error("fakeRails=all is only allowed on localhost or 127.0.0.1");
  }
  // Fake rails only exist when explicitly enabled (FAKE_RAILS), never merely because of devMode.
  rails ??= railsFromEnv(process.env, { allowFake: fakeRails !== "off", dual: fakeRails === "allowlist", fakeWebhookSecret });
  if (fakeRails === "off" && (rails.has("fake") || rails.defaultRail === "fake")) throw new Error("the fake payment rail needs FAKE_RAILS=allowlist or all");
  if (fakeRails === "off" && rails.has("crypto") && (rails.get("crypto") as { isFake?: boolean }).isFake) throw new Error("the fake crypto provider needs FAKE_RAILS=allowlist or all");
  rails.configurePolicy(fakeRails, fakeRailEmails).configureTopupMax(walletTopupMaxMinor);
  configureRails(rails);
  configureAnalytics(authSecret);
  const app = Fastify({ trustProxy: typeof trustProxy === "number" ? (_addr: string, hop: number) => hop < trustProxy : trustProxy, logger: { level: logLevel, serializers: { req: (req) => ({ method: req.method, url: redactMcpUrl(req.url), host: req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort }) } }, genReqId: (req) => safeRequestId(req.headers["x-request-id"]) });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandlers(app);
  emailSender ??= new DevEmailSender(mailbox, app.log);
  const publicBase = baseUrl;

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: { title: "Khonevadeh API", version: "0.0.0" },
    },
    transform: jsonSchemaTransform,
  });

  const r = app.withTypeProvider<ZodTypeProvider>();

  r.route({
    method: healthRoute.method,
    url: healthRoute.path,
    schema: { response: { 200: healthRoute.output, 503: problemSchema }, tags: ["ops"] },
    handler: async () => {
      try {
        await db.execute(sql`select 1`);
      } catch {
        throw new ApiError(503, "db_unavailable", "Database is not reachable");
      }
      return { status: "ok" as const, db: "up" as const };
    },
  });

  const auth = createAuth({ db, secret: authSecret, baseURL: baseUrl, email: emailSender, trustedOrigins, rateLimit, onAudit: (e) => recordAudit(db, e), google });
  configureAuthProviders({ google: Boolean(google) });
  app.decorateRequest("principal", null);
  app.decorate("resolvePrincipal", (req: FastifyRequest) => resolvePrincipal(req, { db, auth }));

  // Better Auth: buyers (email OTP) and staff (password + TOTP) under /v1/auth/*
  app.route({
    method: ["GET", "POST"],
    url: "/v1/auth/*",
    schema: { hide: true },
    handler: async (req, reply) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === "string" && k !== "content-length") headers.set(k, v);
      }
      headers.set("x-forwarded-for", req.ip);
      const body = req.method === "GET" || req.body === undefined ? undefined : JSON.stringify(req.body);
      const res = await auth.handler(new Request(new URL(req.url, publicBase), { method: req.method, headers, body }));
      reply.status(res.status);
      res.headers.forEach((v, k) => {
        if (k !== "set-cookie" && k !== "content-length" && k !== "content-encoding") reply.header(k, v);
      });
      const cookies = res.headers.getSetCookie();
      if (cookies.length) reply.header("set-cookie", cookies);
      return reply.send(await res.text());
    },
  });

  if (devMailbox && devMailboxToken) {
    const digest = (v: string) => createHash("sha256").update(v).digest();
    const want = digest(devMailboxToken);
    app.get("/v1/dev/mailbox", { schema: { hide: true } }, async (req) => {
      const sent = req.headers["x-dev-mailbox-token"];
      const email = (req.query as { email?: unknown }).email;
      if (typeof sent !== "string" || !timingSafeEqual(digest(sent), want) || typeof email !== "string" || !email) {
        throw new ApiError(404, "not_found", "Not found");
      }
      return { entry: mailbox.get(email) ?? null };
    });
  }

  await registerPaymentWebhooks(app, db, getRails, { fakeEnabled: () => fakeRails !== "off" });
  await registerMediaHttp(app, db);
  await registerTiles(app, { enabledCountries: () => enabledCountries(db) });
  if (rateLimit) {
    // Public confirm endpoints take a guessable-in-theory secret: cap attempts per client IP (sliding window in Postgres,
    // so the cap holds across restarts and API replicas).
    const CAP = 20;
    const WINDOW_MS = 60_000;
    app.addHook("onRequest", async (req, reply) => {
      const limited = req.url.startsWith("/v1/confirm") || req.url.startsWith("/v1/geo/") || (req.method === "POST" && req.url.startsWith("/v1/analytics"));
      if (!limited) return;
      const bucket = req.url.startsWith("/v1/confirm") ? "confirm" : req.url.startsWith("/v1/geo/") ? "geo" : "analytics";
      // The tracker batches every few seconds, so it gets the same per-minute budget as the analytics service itself.
      if (!(await consumeWindow(db, `ip:${bucket}:${req.ip}`, bucket === "analytics" ? 300 : CAP, WINDOW_MS))) {
        return reply.code(429).header("retry-after", String(WINDOW_MS / 1000)).send({ type: "about:blank", title: "Too Many Requests", status: 429, code: "rate_limited", detail: "Too many attempts, try again shortly" });
      }
    });
  }

  if (rateLimit) {
    // Public "request a product" and contact forms: a small per-IP budget so the staff queue cannot be flooded.
    app.addHook("onRequest", async (req, reply) => {
      // The old /v1/catalog/product-requests path shares the bucket until it is removed.
      if (req.method !== "POST" || !(req.url.startsWith("/v1/product-requests") || req.url.startsWith("/v1/contact") || req.url.startsWith("/v1/catalog/product-requests"))) return;
      if (!(await consumeWindow(db, `ip:requests:${req.ip}`, REQUESTS_RATE_MAX, REQUESTS_RATE_WINDOW_MS))) {
        return reply.code(429).header("retry-after", String(REQUESTS_RATE_WINDOW_MS / 1000)).send({ type: "about:blank", title: "Too Many Requests", status: 429, code: "rate_limited", detail: "Too many requests, try again later" });
      }
    });
  }

  // CSRF for cookie-authenticated mutations on our own routes (Better Auth checks /v1/auth/* itself): a browser always
  // sends Origin on a cross-origin POST, so a present-but-untrusted Origin (or Sec-Fetch-Site: cross-site) is refused.
  // Bearer-token calls carry no ambient credentials and are exempt; server-to-server calls send no Origin.
  const csrfOrigins = new Set([new URL(publicBase).origin, ...(trustedOrigins ?? [])].map((o) => o.replace(/\/$/, "")));
  app.addHook("onRequest", async (req) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
    if (!req.headers.cookie || req.headers.authorization || req.url.startsWith("/v1/auth/")) return;
    const origin = req.headers.origin;
    const site = req.headers["sec-fetch-site"];
    // Backoffice BFF uploads (multipart through the Next server) rely on the SameSite=Lax session cookie: Lax cookies are not
    // sent on cross-site POSTs, so those requests carry no cookie here and never reach this check.
    if ((typeof origin === "string" && origin !== "null" ? !csrfOrigins.has(origin) : origin === "null") || site === "cross-site") {
      throw new ApiError(403, "csrf_origin", "Cross-origin request refused");
    }
  });

  registerRestRoutes(app, routeImpls, db);
  registerMcp(app, routeImpls, db);

  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  return app;
}
