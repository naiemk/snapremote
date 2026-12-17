# Status

| Milestone | Scope | State |
|---|---|---|
| M0 | Foundations: monorepo, money, db, schemas, api skeleton, CI, images | In progress |
| M1 | Catalog, ordering, payments, fulfillment (first sellable slice) | Not started |
| M2 | Subscriptions, MCP, notifications, reporting | Not started |
| Hardening | Security review, load, backups, runbooks | Not started |

## PR stack

1. `m0/scaffold` - workspace, money, db, schemas, api, Docker, CI (this PR)

## Follow-ups

- DB roles: the app currently runs as the table owner, so append-only/no-delete triggers can be dropped by the app role. Hardening will split a migrate-owner role from a restricted app role.
