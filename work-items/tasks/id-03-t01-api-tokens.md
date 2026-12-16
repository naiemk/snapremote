---
id: ID-03-T01
title: API tokens
story: ID-03
epic: id
status: todo
---

# ID-03-T01 — API tokens

## Spec

- ../../docs/06-backoffice-and-mcp.md §4.1

## Possible

- `apps/api/src/modules/identity/tokens/*`
- `apps/backoffice/src/app/settings/tokens/*`

## Do

1. Token create/revoke; hash with a pepper; prefix for identification.
2. Bearer auth plugin resolving to an `agent` principal with scopes.
3. Per-token rate limit and write budget counters.

## Tests

Integration tests for scope checks and revocation.

## Done when

A token with `catalog:read` cannot call a write route.
