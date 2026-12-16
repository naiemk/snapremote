---
id: ID-02-T01
title: Staff auth with 2FA
story: ID-02
epic: id
status: todo
---

# ID-02-T01 — Staff auth with 2FA

## Spec

- ../../docs/05-architecture.md §7

## Possible

- `apps/api/src/modules/identity/staff/*`
- `apps/backoffice/src/app/(auth)/*`

## Do

1. Separate staff user table and cookie scoped to the ops host.
2. Invite flow; enforced TOTP/passkey enrolment.
3. Step-up re-auth helper for sensitive actions.

## Tests

E2E: invite → enrol 2FA → sign in.

## Done when

No staff session exists without 2FA.
