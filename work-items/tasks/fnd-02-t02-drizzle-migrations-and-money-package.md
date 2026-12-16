---
id: FND-02-T02
title: Drizzle, migrations and money package
story: FND-02
epic: fnd
status: todo
---

# FND-02-T02 — Drizzle, migrations and money package

## Spec

- ../../docs/05-architecture.md §4.2

## Possible

- `packages/db/*`
- `packages/money/*`

## Do

1. Drizzle config, UUIDv7 helper, `timestamps` and `archived_at` mixins.
2. Migration runner with `pg_advisory_lock`; run on api start.
3. `packages/money`: `Money{amountMinor: bigint, currency}`; add/sub/multiply by rational; banker's rounding; IRR has zero decimals; FX convert with a rate id.
4. Property tests for money math.

## Tests

Vitest property tests; a migration test applies all migrations to an empty DB twice.

## Done when

No float appears in money code (lint rule forbids `number` amounts in `packages/money` APIs).
