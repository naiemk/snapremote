# Epic: E02 ID — Identity, accounts and RBAC

Status: todo · Starts: M0

## Outcome

Buyers sign in with email OTP (passkeys optional); staff sign in with 2FA to the back office; roles from 05 §7 gate every admin route; API tokens with scopes exist for MCP; every sensitive action lands in the audit log.

## Risks

- No auth vendor that could cut off Iran-related business (D-06).
- Staff and buyer sessions must not share cookies across hostnames.
- Audit log must be append-only (no UPDATE/DELETE grants).

## Stories

- [ID-01](../stories/id-01-buyer-sign-up-and-sign-in.md): Buyer sign-up and sign-in (M0)
- [ID-02](../stories/id-02-staff-accounts-2fa-and-roles.md): Staff accounts, 2FA and roles (M0)
- [ID-03](../stories/id-03-api-tokens-and-audit-log.md): API tokens and audit log (M0)
- [ID-04](../stories/id-04-account-self-service-and-data-rights.md): Account self-service and data rights (M2)

## Tasks

| Task | Story | Status |
| --- | --- | --- |
| [ID-01-T01](../tasks/id-01-t01-better-auth-for-buyers.md) | ID-01 | todo |
| [ID-02-T01](../tasks/id-02-t01-staff-auth-with-2fa.md) | ID-02 | todo |
| [ID-02-T02](../tasks/id-02-t02-rbac-policy-and-back-office-shell.md) | ID-02 | todo |
| [ID-03-T01](../tasks/id-03-t01-api-tokens.md) | ID-03 | todo |
| [ID-03-T02](../tasks/id-03-t02-audit-log.md) | ID-03 | todo |

## Spec pointers

- docs/05-architecture.md §5, §7
- docs/06-backoffice-and-mcp.md §4.1
