# Epic: E12 MCP — Agent automation (MCP)

Status: todo · Starts: M1

## Outcome

An MCP server at `/mcp` exposes the tool catalogue from 06 §4.2 over Streamable HTTP with scoped tokens, dry-run, draft-by-default writes, budgets and full audit; agents onboard the catalog and produce ops/finance digests.

## Risks

- Agents must not move money in M1 (D-07).
- SSRF through `media.upload_from_url`.
- Prompt injection from vendor sheets and messages: drafts + review queue contain the blast radius.

## Stories

- [MCP-01](../stories/mcp-01-mcp-server-foundation.md): MCP server foundation (M1)
- [MCP-02](../stories/mcp-02-catalog-and-media-tools.md): Catalog and media tools (M1)
- [MCP-03](../stories/mcp-03-pricing-fulfillment-and-package-tools.md): Pricing, fulfillment and package tools (M1)
- [MCP-04](../stories/mcp-04-orders-alerts-and-reports-tools.md): Orders, alerts and reports tools (M2)

## Tasks

Broken down into tasks before the epic's milestone starts.

## Spec pointers

- docs/06-backoffice-and-mcp.md §3–4
