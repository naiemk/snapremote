# Epic: E00 FND — Foundations & deploy

Status: todo · Starts: M0

## Outcome

A TypeScript monorepo with an api (api + worker modes), shop and back office builds in CI, publishes GHCR images, and auto-deploys to the `srtest` staging product through vibed-infra 0.9, behind the host gateway with TLS. Postgres runs with nightly off-site backups. Local dev is one `pnpm dev` against a compose stack with seed data.

## Risks

- vibed-infra may not route a second UI hostname (`ops.`) to an overlay container (D-12). Verify early, in FND-03.
- Migration-on-start must hold an advisory lock or two replicas race.
- Secrets must live only in the VPS `.env`; `.env.*.example` holds placeholders.
- The packaged `dist/` drifts from the templates if CI does not check it.

## Stories

- [FND-01](../stories/fnd-01-monorepo-and-toolchain.md): Monorepo and toolchain (M0)
- [FND-02](../stories/fnd-02-api-skeleton-database-and-outbox.md): API skeleton, database and outbox (M0)
- [FND-03](../stories/fnd-03-vibed-infra-deploy-to-staging.md): vibed-infra deploy to staging (M0)
- [FND-04](../stories/fnd-04-observability.md): Observability (M0)

## Tasks

| Task | Story | Status |
| --- | --- | --- |
| [FND-01-T01](../tasks/fnd-01-t01-scaffold-the-pnpm-turborepo-workspace.md) | FND-01 | todo |
| [FND-01-T02](../tasks/fnd-01-t02-local-infra-compose-and-seed.md) | FND-01 | todo |
| [FND-02-T01](../tasks/fnd-02-t01-fastify-app-openapi-and-errors.md) | FND-02 | todo |
| [FND-02-T02](../tasks/fnd-02-t02-drizzle-migrations-and-money-package.md) | FND-02 | todo |
| [FND-02-T03](../tasks/fnd-02-t03-outbox-pg-boss-worker-and-idempotency.md) | FND-02 | todo |
| [FND-03-T01](../tasks/fnd-03-t01-dockerfiles-and-ghcr-pipeline.md) | FND-03 | todo |
| [FND-03-T02](../tasks/fnd-03-t02-vibed-infra-templates-package-sh-and-dri.md) | FND-03 | todo |
| [FND-03-T03](../tasks/fnd-03-t03-backups-and-restore-drill.md) | FND-03 | todo |
| [FND-04-T01](../tasks/fnd-04-t01-logging-tracing-and-error-tracking.md) | FND-04 | todo |

## Spec pointers

- docs/05-architecture.md
- docs/decisions.md (D-01..D-05, D-12, D-13)
