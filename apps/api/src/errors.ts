import type { FastifyError, FastifyInstance } from "fastify";
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from "fastify-type-provider-zod";
import { redactMcpUrl } from "./redact-url.js";

const PROBLEM = "application/problem+json";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Machine-readable parameters of the error (for example the limit that was hit), sent as `details`. */
    readonly details?: Record<string, string | number | boolean | null>,
  ) {
    super(message);
  }
}

function problem(status: number, code: string, title: string, detail?: string, instance?: string) {
  return { type: `https://snapremote.dev/problems/${code}`, title, status, code, detail, instance };
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((req, reply) => {
    reply
      .code(404)
      .type(PROBLEM)
      .send(problem(404, "not_found", "Not Found", `Route ${req.method} ${redactMcpUrl(req.url)} not found`, redactMcpUrl(req.url)));
  });

  app.setErrorHandler((err: FastifyError | ApiError, req, reply) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).type(PROBLEM).send({ ...problem(err.status, err.code, err.message, undefined, redactMcpUrl(req.url)), ...(err.details ? { details: err.details } : {}) });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply
        .code(400)
        .type(PROBLEM)
        .send({ ...problem(400, "validation_error", "Bad Request", "Request validation failed", redactMcpUrl(req.url)), issues: err.validation });
    }
    const status = isResponseSerializationError(err) ? 500 : ((err as FastifyError).statusCode ?? 500);
    if (status >= 500) {
      req.log.error({ err }, "unhandled error");
      return reply.code(500).type(PROBLEM).send(problem(500, "internal_error", "Internal Server Error", undefined, redactMcpUrl(req.url)));
    }
    return reply.code(status).type(PROBLEM).send(problem(status, "bad_request", err.message, undefined, redactMcpUrl(req.url)));
  });
}
