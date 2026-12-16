---
id: FND-04-T01
title: Logging, tracing and error tracking
story: FND-04
epic: fnd
status: todo
---

# FND-04-T01 — Logging, tracing and error tracking

## Spec

- ../../docs/05-architecture.md §2 Observability

## Possible

- `apps/api/src/platform/telemetry/*`
- `apps/shop/instrumentation.ts`
- `apps/backoffice/instrumentation.ts`

## Do

1. Pino with redaction of PII fields; OTel SDK with HTTP + pg instrumentation.
2. Error tracker SDKs; source maps uploaded in CI.
3. Uptime monitors and a pg-boss failed-job alert.

## Tests

Unit test for log redaction.

## Done when

Staging errors and traces visible; PII never logged.
