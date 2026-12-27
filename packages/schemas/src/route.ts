import type { z } from "zod";

// ---- route registry -------------------------------------------------------
// One definition per endpoint; REST (Fastify) and MCP tools are both generated from it later.
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RouteDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly input: I;
  readonly output: O;
  /** Token scope required, e.g. "countries:read". "public" for unauthenticated routes. */
  readonly scope: string;
  /** Stable tool/operation name (snake_case). Derived from method + path when omitted. */
  readonly name?: string;
  /** Extra `_meta` for the MCP tool descriptor, e.g. {"openai/fileParams": ["image"]} so ChatGPT passes attached files as file objects. */
  readonly mcpMeta?: Readonly<Record<string, unknown>>;
}

/** Derives a tool name: GET /v1/admin/tokens/:id -> get_admin_tokens_by_id. */
export function routeName(def: Pick<RouteDef, "method" | "path" | "name">): string {
  if (def.name) return def.name;
  const parts = def.path
    .split("/")
    .filter((p) => p && !/^v\d+$/.test(p))
    .map((p) => (p.startsWith(":") ? `by_${p.slice(1)}` : p.replace(/[^a-zA-Z0-9]+/g, "_")));
  return [def.method.toLowerCase(), ...parts].join("_");
}

export function defineRoute<I extends z.ZodType, O extends z.ZodType>(def: RouteDef<I, O>): RouteDef<I, O> {
  return def;
}

