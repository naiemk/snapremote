import swagger from "@fastify/swagger";
import { sql } from "drizzle-orm";
import { healthRoute, problemSchema } from "@snapremote/schemas";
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
import { DevEmailSender, DevMailbox, type EmailSender } from "./auth/email.js";
import { resolvePrincipal } from "./auth/principal.js";
import { ApiError, registerErrorHandlers } from "./errors.js";
import { registerMcp } from "./mcp.js";
import { registerMediaHttp } from "./media-http.js";
import { registerTiles } from "./tiles.js";
import { enabledCountries } from "./routes/recipients.js";
import { registerRestRoutes } from "./registry.js";
import { routeImpls } from "./routes/index.js";
import { configureRails, getRails, railsFromEnv, type Rails } from "./payments/rails.js";
import { registerPaymentWebhooks } from "./payments/webhook.js";

export interface AppDeps {
  db: Db;
  logLevel?: string;
  /** Dev conveniences (dev secret/base URL, console email sender). Off by default. */
  devMode?: boolean;
  /** Mount GET /v1/dev/mailbox. Off by default; only for the dev box. */
  devMailbox?: boolean;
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
}

export async function buildApp({
  db,
  logLevel = "info",
  devMode = false,
  devMailbox = false,
  rateLimit = true,
  trustProxy = false,
  authSecret = devMode ? DEV_AUTH_SECRET : undefined,
  baseUrl = devMode ? "http://localhost:3000" : undefined,
  trustedOrigins,
  emailSender,
  mailbox = new DevMailbox(),
  rails,
}: AppDeps): Promise<FastifyInstance> {
  if (!authSecret || !baseUrl) throw new Error("authSecret and baseUrl are required unless devMode");
  if (!emailSender && !devMode) throw new Error("emailSender is required unless devMode");
  // The fake rail accepts a public webhook secret: it may only exist in devMode/tests.
  rails ??= railsFromEnv(process.env, { allowFake: devMode });
  if (!devMode && (rails.has("fake") || rails.defaultRail === "fake")) throw new Error("the fake payment rail is only allowed in devMode");
  if (!devMode && rails.has("crypto") && (rails.get("crypto") as { isFake?: boolean }).isFake) throw new Error("the fake crypto provider is only allowed in devMode");
  configureRails(rails);
  const app = Fastify({ trustProxy: typeof trustProxy === "number" ? (_addr: string, hop: number) => hop < trustProxy : trustProxy, logger: { level: logLevel }, genReqId: (req) => (req.headers["x-request-id"] as string) ?? crypto.randomUUID() });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandlers(app);
  emailSender ??= new DevEmailSender(mailbox, app.log);
  const publicBase = baseUrl;

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: { title: "SnapRemote API", version: "0.0.0" },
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

  const auth = createAuth({ db, secret: authSecret, baseURL: baseUrl, email: emailSender, trustedOrigins, rateLimit, onAudit: (e) => recordAudit(db, e) });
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

  if (devMailbox) {
    app.get("/v1/dev/mailbox", { schema: { hide: true } }, async (req) => {
      const email = (req.query as { email?: string }).email;
      if (email) return { entry: mailbox.get(email) ?? null };
      return { entries: mailbox.all(), messages: mailbox.allMail() };
    });
  }

  await registerPaymentWebhooks(app, db, getRails, { devMode });
  await registerMediaHttp(app, db);
  await registerTiles(app, { enabledCountries: () => enabledCountries(db) });
  if (rateLimit) {
    // Public confirm endpoints take a guessable-in-theory secret: cap attempts per client IP (token bucket, in memory).
    const bucket = new Map<string, { tokens: number; at: number }>();
    const CAP = 20;
    const PER_MS = 60_000 / CAP; // one attempt every 3 s sustained, bursts of 20
    app.addHook("onRequest", async (req, reply) => {
      // Also anonymous "request a product" posts, so the staff queue cannot be flooded.
      const limited = req.url.startsWith("/v1/confirm") || (req.method === "POST" && req.url.startsWith("/v1/catalog/product-requests"));
      if (!limited) return;
      const now = Date.now();
      const b = bucket.get(req.ip) ?? { tokens: CAP, at: now };
      b.tokens = Math.min(CAP, b.tokens + (now - b.at) / PER_MS);
      b.at = now;
      if (bucket.size > 10_000) bucket.clear();
      if (b.tokens < 1) {
        bucket.set(req.ip, b);
        return reply.code(429).header("retry-after", "3").send({ type: "about:blank", title: "Too Many Requests", status: 429, code: "rate_limited", detail: "Too many attempts, try again shortly" });
      }
      b.tokens -= 1;
      bucket.set(req.ip, b);
    });
  }

  registerRestRoutes(app, routeImpls, db);
  registerMcp(app, routeImpls, db);

  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  return app;
}
