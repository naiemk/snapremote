---
id: FND-02-T01
title: Fastify app, OpenAPI and errors
story: FND-02
epic: fnd
status: todo
---

# FND-02-T01 — Fastify app, OpenAPI and errors

## Spec

- ../../docs/05-architecture.md §5

## Possible

- `apps/api/src/main-api.ts`
- `apps/api/src/app.ts`
- `apps/api/src/plugins/*`

## Do

1. Fastify + `fastify-type-provider-zod`; register modules as plugins.
2. OpenAPI generation; Scalar or Swagger UI at `/api/docs` (non-prod).
3. RFC 9457 error handler with stable `code`s; request id from the gateway header or generated.
4. `/api/health` (DB ping) and `/api/ready`.

## Tests

Unit + contract snapshot of `/api/openapi.json`.

## Done when

Health returns 200 with a live DB, 503 without.
