---
id: FND-02-T03
title: Outbox, pg-boss worker and idempotency
story: FND-02
epic: fnd
status: todo
---

# FND-02-T03 — Outbox, pg-boss worker and idempotency

## Spec

- ../../docs/05-architecture.md §6

## Possible

- `apps/api/src/main-worker.ts`
- `apps/api/src/platform/outbox/*`
- `apps/api/src/platform/idempotency/*`

## Do

1. `outbox` table written in the same transaction as the domain change.
2. Dispatcher in the worker publishes to pg-boss; handlers keyed by event id (dedupe table).
3. Cron registration helper for pg-boss schedules.
4. Idempotency-Key middleware: store request hash + response for 24h; replay or 409 on mismatch.

## Tests

Integration: crash between commit and publish still delivers once; same key replays the response.

## Done when

An example `ping.created` event is handled exactly once under retries.
