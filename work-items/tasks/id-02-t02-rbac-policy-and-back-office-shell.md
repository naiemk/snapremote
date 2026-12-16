---
id: ID-02-T02
title: RBAC policy and back office shell
story: ID-02
epic: id
status: todo
---

# ID-02-T02 — RBAC policy and back office shell

## Spec

- ../../docs/05-architecture.md §7
- ../../docs/03-ux.md §3

## Possible

- `apps/api/src/platform/authz/*`
- `apps/backoffice/src/app/layout.tsx`

## Do

1. Role → permission map as code; `can()` + Fastify preHandler.
2. Table-driven tests for every role × permission.
3. Back office shell (sidebar, command palette, role-filtered nav).

## Tests

Permission matrix test; e2e per role.

## Done when

Every `/api/v1/admin/*` route declares a permission; a lint/test fails if one does not.
