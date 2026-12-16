# CART-02: Delivery days and windows

Status: todo · Milestone: M1 · Epic: [CART](../epics/e06-cart.md)

As a buyer, I pick a delivery day and a broad window per delivery, and only days our vendors can meet are offered.

## Acceptance criteria

- Delivery-day calendar per service area (placement cutoff, holidays, Friday rules, daily caps); broad windows where vendors support them.
- Days without vendor coverage are greyed with a reason; a per-area daily cap is held for 15 min at checkout.

## Decisions

D-20 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Concurrency test: daily cap not exceeded.
