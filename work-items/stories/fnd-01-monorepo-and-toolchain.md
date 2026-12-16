# FND-01: Monorepo and toolchain

Status: todo · Milestone: M0 · Epic: [FND](../epics/e00-fnd.md)

As an engineer, I clone the repo, run `pnpm i && pnpm dev`, and get every app running against local infra with seed data.

## Acceptance criteria

- pnpm workspaces + Turborepo with `apps/{shop,backoffice,api}` and `packages/{ui,schemas,sdk,db,money,i18n,emails,config}`.
- Shared tsconfig/eslint/prettier; module-boundary lint rule fails on a cross-module import.
- `deploy/docker-compose.yml` runs postgres, minio, imgproxy, mailpit.
- `pnpm dev`, `pnpm test`, `pnpm lint`, `pnpm typecheck` work from the root.

## Decisions

D-01 — see [decisions](../../docs/decisions.md).

## Tasks

- [FND-01-T01](../tasks/fnd-01-t01-scaffold-the-pnpm-turborepo-workspace.md): Scaffold the pnpm + Turborepo workspace
- [FND-01-T02](../tasks/fnd-01-t02-local-infra-compose-and-seed.md): Local infra compose and seed

## Tests

- CI job runs lint, typecheck and unit tests on every PR.
