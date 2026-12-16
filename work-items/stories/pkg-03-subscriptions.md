# PKG-03: Subscriptions

Status: todo · Milestone: M2 · Epic: [PKG](../epics/e08-pkg.md)

As a buyer, I subscribe weekly for my parents and my saved card is charged before each cycle.

## Acceptance criteria

- Subscription with cycles (05 §4.3); cutoff lock; charge the saved card off-session at T−72h (PAY-03), wallet as fallback; reminders before charge.
- Skip, pause, change size, change recipient/address/delivery day.

## Decisions

D-19 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration for the cycle state machine; e2e manage.
