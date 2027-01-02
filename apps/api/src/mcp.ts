import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { GUEST_ROUTES, HUMAN_ONLY_SCOPES, hasScope } from "@snapremote/schemas";
import type { Db } from "@snapremote/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ApiError } from "./errors.js";
import { invoke, type RouteImpl } from "./registry.js";
import type { Principal } from "./auth/principal.js";
import { TOKEN_PREFIX } from "./auth/tokens.js";

type JsonSchema = Record<string, unknown>;

function jsonSchema(schema: z.ZodType, io: "input" | "output"): JsonSchema {
  const out = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as JsonSchema;
  delete out.$schema;
  return out;
}

/** The single visibility predicate: ListTools and CallTool both use it, so a tool that is hidden cannot be called. */
export function toolVisible(i: RouteImpl, principal: Principal | null): boolean {
  return !!(
    i.mcp &&
    (i.def.scope === "public" ||
      // "self" routes act on the signed-in buyer's own data: tokens and staff never see them.
      (i.def.scope === "self" ? (i.def.name === "whoami" ? !!principal : principal?.type === "user" && (!principal.anonymous || GUEST_ROUTES.has(i.def.name ?? ""))) : principal && hasScope(principal.scopes, i.def.scope)))
  );
}

/** MCP tool definitions derived from the route registry (name, description, zod -> JSON Schema). */
export function toolList(impls: RouteImpl[], principal: Principal | null) {
  return impls
    .filter((i) => toolVisible(i, principal))
    .map((i) => ({
      name: i.name,
      description: `${i.def.method} ${i.def.path} (scope: ${i.def.scope})`,
      inputSchema: jsonSchema(i.def.input, "input") as { type: "object" } & JsonSchema,
      outputSchema: jsonSchema(i.def.output, "output") as { type: "object" } & JsonSchema,
      // ChatGPT treats a tool without readOnlyHint as a write and asks the user to confirm every call.
      annotations: { title: i.name, readOnlyHint: i.def.method === "GET" },
      ...(i.def.mcpMeta ? { _meta: { ...i.def.mcpMeta } } : {}),
    }));
}

/** ChatGPT sometimes sends a declared file param as a bare file id: that cannot be downloaded, so say how to recover. */
export function assertFileParamsAreObjects(impl: RouteImpl, args: unknown): void {
  const params = impl.def.mcpMeta?.["openai/fileParams"];
  if (!Array.isArray(params) || !args || typeof args !== "object") return;
  for (const name of params as string[]) {
    const v = (args as Record<string, unknown>)[name];
    if (typeof v === "string" || (Array.isArray(v) && v.some((x) => typeof x === "string"))) {
      throw new ApiError(400, "file_reference_unusable", "The file reference cannot be downloaded: attach the file again or give a URL");
    }
  }
}

function errorResult(err: unknown) {
  const body =
    err instanceof ApiError
      ? { status: err.status, code: err.code, detail: err.message }
      : { status: 500, code: "internal_error", detail: "Internal Server Error" };
  return { isError: true as const, content: [{ type: "text" as const, text: JSON.stringify(body) }], structuredContent: body };
}

/** POST /mcp: stateless Streamable HTTP. One Server per request; the bearer token decides the tools. */
export function registerMcp(app: FastifyInstance, impls: RouteImpl[], db: Db): void {
  const handler = async (req: FastifyRequest, reply: FastifyReply, urlKey?: string) => {
    if (urlKey !== undefined) {
      // The key in the path stands in for the Authorization header, and only for MCP. A header and a URL key together is refused.
      if (!urlKey.startsWith(TOKEN_PREFIX)) throw new ApiError(401, "unauthorized", "Invalid key");
      if (req.headers.authorization) throw new ApiError(400, "ambiguous_credentials", "Send the key in the URL or the Authorization header, not both");
      delete req.headers.cookie;
      req.headers.authorization = `Bearer ${urlKey}`;
    }
    const principal = await req.server.resolvePrincipal(req);
    if (!principal) throw new ApiError(401, "unauthorized", "Bearer token required");
    if (urlKey !== undefined) {
      // A URL key sits in a third-party connector's settings: it may not mint or revoke other keys.
      const risky = principal.scopes.includes("*") ? ["*"] : principal.scopes.filter((s) => s === "tokens:manage" || (HUMAN_ONLY_SCOPES as readonly string[]).includes(s));
      if (risky.length)
        throw new ApiError(403, "scope_not_allowed_in_url", `Keys holding ${risky.join(", ")} cannot be used in the URL; send the key as an "Authorization: Bearer" header instead, or mint a key without those scopes`);
      req.log.info({ tokenId: principal.id }, "mcp url-key auth");
    }

    const server = new Server({ name: "khonevadeh", version: "0.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolList(impls, principal) }));
    server.setRequestHandler(CallToolRequestSchema, async (call) => {
      const impl = impls.find((i) => i.name === call.params.name && toolVisible(i, principal));
      if (!impl) return errorResult(new ApiError(404, "unknown_tool", `Unknown tool: ${call.params.name}`));
      try {
        assertFileParamsAreObjects(impl, call.params.arguments);
        const out = impl.def.output.parse(await invoke(impl, { db, principal }, call.params.arguments)) as Record<string, unknown>;
        return { content: [{ type: "text" as const, text: JSON.stringify(out) }], structuredContent: out };
      } catch (err) {
        if (!(err instanceof ApiError)) req.log.error({ err }, "mcp tool failed");
        return errorResult(err);
      }
    });

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  };
  app.post("/mcp", { schema: { hide: true }, bodyLimit: 1024 * 1024 }, (req, reply) => handler(req, reply));
  app.post<{ Params: { key: string } }>("/mcp/k/:key", { schema: { hide: true }, bodyLimit: 1024 * 1024 }, (req, reply) => handler(req, reply, req.params.key));

  const notAllowed = async (_req: unknown, reply: { code: (n: number) => { header: (k: string, v: string) => { send: (b: unknown) => unknown } } }) =>
    reply.code(405).header("allow", "POST").send({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed (stateless server)" }, id: null });
  app.get("/mcp", { schema: { hide: true } }, notAllowed);
  app.delete("/mcp", { schema: { hide: true } }, notAllowed);
  app.get("/mcp/k/:key", { schema: { hide: true } }, notAllowed);
  app.delete("/mcp/k/:key", { schema: { hide: true } }, notAllowed);
}
