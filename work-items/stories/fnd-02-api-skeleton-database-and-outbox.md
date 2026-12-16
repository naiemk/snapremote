# FND-02: API skeleton, database and outbox

Status: todo · Milestone: M0 · Epic: [FND](../epics/e00-fnd.md)

As an engineer, I add a module with a service, routes and tables, and I get OpenAPI, migrations, jobs and events for free.

## Acceptance criteria

- Fastify app with zod type provider, OpenAPI 3.1 at `/api/openapi.json`, problem+json errors, request ids, pino logs.
- `/api/health` checks the DB. Same image starts as `api` or `worker` by command.
- Drizzle schema in `packages/db`, migrations applied on start under an advisory lock.
- Outbox table + dispatcher → pg-boss; idempotent handler helper; one example event round-trips in a test.
- Idempotency-Key middleware for POSTs; `packages/money` with minor-unit Money and rounding.

## Decisions

D-02, D-03, D-05, D-14 — see [decisions](../../docs/decisions.md).

## Tasks

- [FND-02-T01](../tasks/fnd-02-t01-fastify-app-openapi-and-errors.md): Fastify app, OpenAPI and errors
- [FND-02-T02](../tasks/fnd-02-t02-drizzle-migrations-and-money-package.md): Drizzle, migrations and money package
- [FND-02-T03](../tasks/fnd-02-t03-outbox-pg-boss-worker-and-idempotency.md): Outbox, pg-boss worker and idempotency

## Tests

- Integration tests on Testcontainers Postgres.
