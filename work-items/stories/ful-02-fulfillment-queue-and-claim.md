# FUL-02: Fulfillment queue and claim

Status: todo · Milestone: M1 · Epic: [FUL](../epics/e09-ful.md)

As a fulfiller, I see deliveries to place, sorted by deadline, and claim one so nobody else does.

## Acceptance criteria

- A paid delivery creates a FulfillmentOrder with `deadline_at`; queue sorted by SLA with `SlaTimer`; claim/release with a lock.
- Filters by area, vendor, status; unplaced alert after 4h.

## Decisions

D-20 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: concurrent claims; SLA sweep.
