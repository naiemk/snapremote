# PAY-01: PaymentIntent and the Stripe adapter

Status: todo · Milestone: M1 · Epic: [PAY](../epics/e07-pay.md)

As a buyer, I pay my order by card, Apple Pay or Google Pay inside checkout and see it confirmed.

## Acceptance criteria

- Rail-agnostic PaymentIntent state machine (05 §4.3); adapter interface `createIntent`, `confirm`, `refund`, `handleWebhook`, `listPayouts`; a `fake` rail for tests.
- Stripe adapter: PaymentIntents + Payment Element, 3-D Secure, Radar; signed webhook at `/hooks/payments/stripe`, idempotent per event id.
- Test mode on `srtest` and `srmain` until the gate (D-18); per-rail kill switch in settings.

## Decisions

D-18, D-19 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration with the fake rail and Stripe test mode; webhook signature, replay and out-of-order tests.
