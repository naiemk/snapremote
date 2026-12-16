# PAY-03: Saved cards and off-session charges

Status: todo · Milestone: M2 · Epic: [PAY](../epics/e07-pay.md)

As a subscriber, my saved card is charged before each cycle and I am told if it fails.

## Acceptance criteria

- SetupIntent to save a card; SavedPaymentMethod (brand, last4, expiry only).
- Our subscription engine charges off-session at T−72h; retries with backoff; on final failure use the wallet, then skip and notify.
- Stripe Billing is not used as the source of truth.

## Decisions

D-19 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: success, SCA-required, decline and retry paths in test mode.
