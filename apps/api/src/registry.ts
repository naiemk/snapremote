import { GUEST_ROUTES, hasScope, routeName, type RouteDef } from "@snapremote/schemas";
import type { Db } from "@snapremote/db";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { z } from "zod";
import { recordAudit, type DbExec } from "./audit.js";
import type { Principal } from "./auth/principal.js";
import { ApiError } from "./errors.js";

declare module "fastify" {
  interface FastifyRequest {
    principal: Principal | null;
  }
  interface FastifyInstance {
    resolvePrincipal(req: import("fastify").FastifyRequest): Promise<Principal | null>;
  }
}

/** Fastify preHandler: authenticates (bearer token or session) and enforces the scope. 401 / 403 as problem+json. */
export function requireScope(scope: string): preHandlerAsyncHookHandler {
  return async function (req) {
    if (scope === "public") return;
    const principal = await req.server.resolvePrincipal(req);
    req.principal = principal;
    assertScope(principal, scope);
  };
}

export function assertScope(principal: Principal | null, scope: string): void {
  if (scope === "public") return;
  if (!principal) throw new ApiError(401, "unauthorized", "Authentication required");
  if (!hasScope(principal.scopes, scope)) throw new ApiError(403, "forbidden", `Missing scope: ${scope}`);
}

/** Who is calling over HTTP (absent for MCP). Only the analytics ingestion route reads it; it hashes the values and never stores them. */
export interface ClientInfo {
  ip: string;
  userAgent: string | null;
  host: string | null;
  /** Best-effort: the signed-in or guest user id from the session cookie, or null. */
  resolveUserId: () => Promise<string | null>;
}

export interface RouteCtx<I> {
  input: I;
  client?: ClientInfo;
  principal: Principal | null;
  /** A transaction for mutations (the audit row commits with the change), the pool for reads. */
  db: DbExec;
  /** Result of the route's `prepare` step (heavy work done before the transaction opened). */
  prepared: unknown;
  /** Run after the transaction commits (e.g. removing files); gets the root pool, never the transaction. Skipped when the handler or commit fails. */
  afterCommit: (fn: (pool: Db) => Promise<void>) => void;
}

export interface AuditSpec<I, O> {
  action: string;
  entityType: string;
  entityId: (input: I, output: O) => string | null;
  /** State before the change (read inside the same transaction). */
  before?: (ctx: RouteCtx<I>) => Promise<unknown>;
  /** The handler gets the pool (not a transaction) and writes the audit row itself. */
  manual?: boolean;
  /** Return true to write no audit row (e.g. an idempotent no-op). */
  skip?: (before: unknown, output: O) => boolean;
  after?: (output: O, input: I, ctx: RouteCtx<I>) => unknown | Promise<unknown>;
}

export interface RouteImpl<I = unknown, O = unknown> {
  def: RouteDef;
  name: string;
  tags: string[];
  /** Expose as an MCP tool (default true). */
  mcp: boolean;
  handler: (ctx: RouteCtx<I>) => Promise<O>;
  /** CPU/IO-heavy work run after validation but before any DB transaction opens. */
  /** Runs outside the transaction on the root db: it may read (e.g. an idempotency lookup) but must never write. */
  prepare?: (input: I, env: { db: Db; principal: Principal | null }) => Promise<unknown>;
  /** Called with the prepared value when the handler or the transaction fails, to undo prepare's side effects. */
  discard?: (prepared: unknown) => Promise<void>;
  audit?: AuditSpec<I, O>;
  /** Max request body in bytes (REST). Defaults to Fastify's 1 MB. */
  bodyLimit?: number;
  /** Public route that still wants the caller's session when there is one (never fails on a bad or missing credential). */
  optionalPrincipal?: boolean;
}

/** Binds a registry definition to its handler. Every non-GET route must declare how it is audited. */
export function implement<R extends RouteDef>(
  def: R,
  opts: {
    tags: string[];
    mcp?: boolean;
    bodyLimit?: number;
    optionalPrincipal?: boolean;
    prepare?: (input: z.infer<R["input"]>, env: { db: Db; principal: Principal | null }) => Promise<unknown>;
    discard?: (prepared: unknown) => Promise<void>;
    /** A non-GET route that does not change state (e.g. a lookup that carries a secret in the body). */
    readOnly?: boolean;
    handler: (ctx: RouteCtx<z.infer<R["input"]>>) => Promise<z.input<R["output"]>>;
    audit?: AuditSpec<z.infer<R["input"]>, z.input<R["output"]>>;
  },
): RouteImpl {
  if (opts.optionalPrincipal && def.scope !== "public") throw new Error(`optionalPrincipal is only for public routes (${def.method} ${def.path})`);
  if (def.method !== "GET" && !opts.audit && !opts.readOnly) throw new Error(`Mutation ${def.method} ${def.path} must declare an audit spec`);
  return { def, name: routeName(def), tags: opts.tags, mcp: opts.mcp ?? true, handler: opts.handler as RouteImpl["handler"], audit: opts.audit as RouteImpl["audit"], bodyLimit: opts.bodyLimit, optionalPrincipal: opts.optionalPrincipal, prepare: opts.prepare as RouteImpl["prepare"], discard: opts.discard };
}

/** The single execution path shared by REST and MCP: scope check, input validation, handler, audit. */
export async function invoke(impl: RouteImpl, env: { db: Db; principal: Principal | null; client?: ClientInfo }, raw: unknown): Promise<unknown> {
  assertScope(env.principal, impl.def.scope);
  if (env.principal?.anonymous && impl.def.scope !== "public" && !GUEST_ROUTES.has(impl.name)) {
    throw new ApiError(403, "account_required", "Create an account to use this");
  }
  const parsed = impl.def.input.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new ApiError(400, "validation_error", parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
  }
  const input = parsed.data;
  const prepared = impl.prepare ? await impl.prepare(input, env) : undefined;
  const after: ((pool: Db) => Promise<void>)[] = [];
  const afterCommit = (fn: (pool: Db) => Promise<void>) => void after.push(fn);
  let output: unknown;
  try {
    output = await run(impl, env, input, prepared, afterCommit);
  } catch (err) {
    if (impl.discard) await impl.discard(prepared).catch((e: unknown) => console.error(`[registry] discard failed for ${impl.def.name}`, e));
    throw err;
  }
  for (const fn of after) await fn(env.db).catch((e: unknown) => console.error(`[registry] afterCommit failed for ${impl.def.name}`, e));
  return output;
}

async function run(
  impl: RouteImpl,
  env: { db: Db; principal: Principal | null; client?: ClientInfo },
  input: unknown,
  prepared: unknown,
  afterCommit: RouteCtx<unknown>["afterCommit"],
): Promise<unknown> {
  // manual: the handler commits its own audit row inside its own transactions (money routes that call a provider).
  if (!impl.audit || impl.audit.manual) return impl.handler({ input, principal: env.principal, client: env.client, db: env.db, prepared, afterCommit });
  const audit = impl.audit;
  return env.db.transaction(async (tx) => {
    const ctx = { input, principal: env.principal, client: env.client, db: tx, prepared, afterCommit };
    const before = audit.before ? await audit.before(ctx) : undefined;
    const output = await impl.handler(ctx);
    if (audit.skip?.(before, output)) return output;
    await recordAudit(tx, {
      actor: env.principal,
      action: audit.action,
      entityType: audit.entityType,
      entityId: audit.entityId(input, output),
      before,
      after: audit.after ? await audit.after(output, input, ctx) : output,
    });
    return output;
  });
}

/** Registers every implementation as a Fastify REST route. MCP tools are generated from the same list (see mcp.ts). */
export function registerRestRoutes(app: FastifyInstance, impls: RouteImpl[], db: Db): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  for (const impl of impls) {
    const { def } = impl;
    r.route({
      method: def.method,
      url: def.path,
      schema: { response: { 200: def.output }, tags: impl.tags, operationId: impl.name },
      preHandler: impl.optionalPrincipal
        ? async (req) => {
            req.principal = await req.server.resolvePrincipal(req).catch(() => null);
          }
        : requireScope(def.scope),
      ...(impl.bodyLimit ? { bodyLimit: impl.bodyLimit } : {}),
      handler: async (req) => {
        const mutating = def.method !== "GET" && def.method !== "DELETE";
        const idem = mutating ? req.headers["idempotency-key"] : undefined;
        const raw = {
          ...(req.query as object),
          ...(mutating ? ((req.body as object) ?? {}) : {}),
          ...(typeof idem === "string" ? { idempotencyKey: idem } : {}),
          ...(req.params as object),
        };
        const client: ClientInfo = {
          ip: req.ip,
          userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
          host: typeof req.headers.host === "string" ? req.headers.host : null,
          resolveUserId: async () => (await req.server.resolvePrincipal(req).catch(() => null))?.id ?? null,
        };
        return (await invoke(impl, { db, principal: req.principal ?? null, client }, raw)) as never;
      },
    });
  }
}
