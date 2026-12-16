---
id: ID-03-T02
title: Audit log
story: ID-03
epic: id
status: todo
---

# ID-03-T02 — Audit log

## Spec

- ../../docs/05-architecture.md §7

## Possible

- `apps/api/src/modules/audit/*`
- `apps/backoffice/src/app/settings/audit/*`

## Do

1. Append-only table; DB role without UPDATE/DELETE on it.
2. Service helper `audit.record()` called from admin services; PII redaction in diffs.
3. Viewer with filters by principal, entity and date.

## Tests

Integration: UPDATE on audit table fails; every admin write produces a row.

## Done when

Audit viewer shows human and agent actions.
