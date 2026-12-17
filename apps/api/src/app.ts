import swagger from "@fastify/swagger";
import { sql } from "drizzle-orm";
import { listCountriesRoute, healthRoute, problemSchema } from "@snapremote/schemas";
import { countries, type Db } from "@snapremote/db";
import Fastify, { type FastifyInstance } from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import { ApiError, registerErrorHandlers } from "./errors.js";

export interface AppDeps {
  db: Db;
  logLevel?: string;
}

export async function buildApp({ db, logLevel = "info" }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: logLevel }, genReqId: (req) => (req.headers["x-request-id"] as string) ?? crypto.randomUUID() });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandlers(app);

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

  r.route({
    method: listCountriesRoute.method,
    url: listCountriesRoute.path,
    schema: { response: { 200: listCountriesRoute.output }, tags: ["countries"] },
    handler: async () => {
      const rows = await db.select().from(countries).orderBy(countries.code);
      return {
        countries: rows.map((c) => ({
          code: c.code,
          enabled: c.enabled,
          addressSchema: c.addressSchema as z.infer<typeof listCountriesRoute.output>["countries"][number]["addressSchema"],
        })),
      };
    },
  });

  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  return app;
}
