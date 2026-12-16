---
id: FND-03-T03
title: Backups and restore drill
story: FND-03
epic: fnd
status: todo
---

# FND-03-T03 — Backups and restore drill

## Spec

- ../../docs/05-architecture.md §7 Backups

## Possible

- `deploy/backup/*`
- `deploy/README.md`

## Do

1. Nightly `pg_dump` + minio bucket sync → restic to off-site storage (credentials in `.env`).
2. Retention: 7 daily, 4 weekly, 6 monthly.
3. Document and run one restore into a scratch DB; record the date.

## Tests

Backup script dry-run test in CI (no credentials).

## Done when

One restore performed and documented.
