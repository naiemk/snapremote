import type { FastifyInstance } from "fastify";
import type { Db } from "@snapremote/db";
import { ApiError } from "../errors.js";
import { RailError } from "./rail.js";
import { handleWebhookEvent } from "./service.js";
import type { Rails } from "./rails.js";

/**
 * POST /v1/webhooks/paypal. Encapsulated so the JSON parser keeps the exact raw body: the signature is
 * computed over those bytes, never over a re-serialised object.
 */
export async function registerPaymentWebhooks(app: FastifyInstance, db: Db, rails: () => Rails, opts: { fakeEnabled: () => boolean }): Promise<void> {
  await app.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => done(null, body));
    scope.post("/v1/webhooks/:rail", { schema: { hide: true }, bodyLimit: 256 * 1024 }, async (req, reply) => {
      const name = (req.params as { rail: string }).rail;
      const r = rails();
      if (name !== "paypal" && name !== "crypto" && !(name === "fake" && opts.fakeEnabled())) throw new ApiError(404, "not_found", "Unknown rail");
      if (!r.has(name)) throw new ApiError(503, "rail_not_configured", `Rail ${name} is not configured`);
      const raw = typeof req.body === "string" ? req.body : "";
      let event;
      try {
        event = await r.get(name).parseWebhook(raw, req.headers);
      } catch (e) {
        if (e instanceof RailError) {
          if (e.kind === "bad_signature") {
            req.log.warn({ rail: name, ip: req.ip }, "payments: webhook signature did not verify");
            throw new ApiError(name === "crypto" ? 401 : 400, "bad_signature", e.message);
          }
          throw new ApiError(503, "rail_unavailable", e.message);
        }
        throw e;
      }
      const result = await handleWebhookEvent(db, name, event, req.log, r);
      return reply.code(200).send({ ok: true, result });
    });
  });
}
