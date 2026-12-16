# ID-02: Staff accounts, 2FA and roles

Status: todo · Milestone: M0 · Epic: [ID](../epics/e02-id.md)

As an owner, I invite staff, give them roles, and they must use 2FA.

## Acceptance criteria

- Staff invite by email; TOTP or passkey required before first access.
- Roles from 05 §7; a `can(principal, action, resource)` helper used by every admin route.
- Back office shell with navigation filtered by role; 12h sessions; re-auth for sensitive actions.

## Decisions

D-06 — see [decisions](../../docs/decisions.md).

## Tasks

- [ID-02-T01](../tasks/id-02-t01-staff-auth-with-2fa.md): Staff auth with 2FA
- [ID-02-T02](../tasks/id-02-t02-rbac-policy-and-back-office-shell.md): RBAC policy and back office shell

## Tests

- Unit: permission matrix; e2e: fulfiller cannot open finance.
