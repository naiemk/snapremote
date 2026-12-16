# FND-04: Observability

Status: todo · Milestone: M0 · Epic: [FND](../epics/e00-fnd.md)

As the operator, I see errors, slow requests and job failures without SSH.

## Acceptance criteria

- pino JSON logs with request ids; OpenTelemetry traces from api and worker.
- Sentry (or GlitchTip) in api, worker, shop and back office with release tags.
- Uptime checks on the three hosts; job failure alert.

## Decisions

D-02 — see [decisions](../../docs/decisions.md).

## Tasks

- [FND-04-T01](../tasks/fnd-04-t01-logging-tracing-and-error-tracking.md): Logging, tracing and error tracking

## Tests

- A thrown test error appears in the error tracker on staging.
