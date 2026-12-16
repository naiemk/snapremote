# MCP-01: MCP server foundation

Status: todo · Milestone: M1 · Epic: [MCP](../epics/e12-mcp.md)

As an agent developer, I connect a client to `/mcp` with a token and list the tools I am allowed to use.

## Acceptance criteria

- Streamable HTTP transport in the api; bearer token → principal with scopes; tools filtered by scope.
- Dry-run on all writes; audit on all calls; rate limits and write budgets.
- Contract snapshot of tool schemas.

## Decisions

D-07 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: scope-forbidden error shape; snapshot test.
