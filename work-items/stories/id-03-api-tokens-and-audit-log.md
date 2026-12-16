# ID-03: API tokens and audit log

Status: todo · Milestone: M0 · Epic: [ID](../epics/e02-id.md)

As an owner, I create a scoped, expiring API token for an agent, and I can see everything it did.

## Acceptance criteria

- Tokens: name, owner, scopes (06 §4.1), expiry, optional IP allow-list; shown once, stored hashed.
- Audit log: append-only, human/agent principal, action, entity, before/after diff, request id.
- Back office: token management page and audit viewer with filters.

## Decisions

D-07 — see [decisions](../../docs/decisions.md).

## Tasks

- [ID-03-T01](../tasks/id-03-t01-api-tokens.md): API tokens
- [ID-03-T02](../tasks/id-03-t02-audit-log.md): Audit log

## Tests

- Integration: revoked token rejected; audit rows written for every admin write.
