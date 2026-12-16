# FUL-05: Tracking, POD and re-placement

Status: todo · Milestone: M1 · Epic: [FUL](../epics/e09-ful.md)

As ops, I know each delivery arrived, with a photo or a recipient confirmation, and I can re-place a failed one.

## Acceptance criteria

- Status updates (out for delivery, delivered) by fulfiller or vendor webhook `/hooks/vendors/:provider`; POD photo or recipient confirmation.
- Vendor failure → new attempt with another vendor; failed cost to write-off.

## Decisions

D-20 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration for the state machine; e2e offline POD sync.
