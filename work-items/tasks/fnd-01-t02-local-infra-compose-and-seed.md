---
id: FND-01-T02
title: Local infra compose and seed
story: FND-01
epic: fnd
status: todo
---

# FND-01-T02 — Local infra compose and seed

## Spec

- ../../docs/05-architecture.md §9 Local dev

## Possible

- `deploy/docker-compose.yml`
- `packages/db/seed/*`
- `.env.example`

## Do

1. Compose: postgres 17 (named volume), minio + bucket init, imgproxy (signed), mailpit.
2. `.env.example` with placeholder values only.
3. Seed script (after FND-02 schema exists): ~100 SKUs with images, 3 Tehran service areas with vendors and a fulfiller, 2 buyers with recipients, package plans.

## Tests

`pnpm db:reset && pnpm db:seed` runs in CI against a service container.

## Done when

A fresh clone reaches a seeded, browsable local stack in under 10 minutes.
