# MCP-03: Pricing, fulfillment and package tools

Status: todo · Milestone: M1 · Epic: [MCP](../epics/e12-mcp.md)

As an agent, I watch the fulfillment queue, suggest vendors, draft vendor messages and propose reconciliations, prices and package contents.

## Acceptance criteria

- `pricing.*` (propose only), `packages.*`; `fulfillment.list_queue`, `get`, `suggest_vendor`, `draft_vendor_message`, `add_note`, `mark_placed` (human-confirmed), `propose_reconciliation`; `vendors.list`, `vendors.upsert_draft`.
- Prompts `place_with_vendor`, `reconcile_receipt`.

## Decisions

D-07, D-20 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: proposals land in review; mark_placed needs confirmation.
