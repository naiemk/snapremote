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

## M1 catalog
- Catalog, media, public browse: done (API + MCP tools via the route registry).
- Backoffice /admin/catalog is READ-ONLY (needs BACKOFFICE_API_TOKEN). No staff sign-in exists, so no anonymous server actions: create/edit/publish/upload are API/MCP-only for now. Add editor forms once session auth lands.
- Dev seed: SEED_DEMO_CATALOG=1 with the seed CLI. Shop reads the API at runtime via INTERNAL_API_URL/API_URL (no next.config rewrites).
- TODO(staff sign-in): the back office uses a shared `BACKOFFICE_API_TOKEN`, so admin Settings/Areas are read-only (mutating server actions removed; changes go via API/MCP). Re-add the controls once staff sessions exist.
