# FUL-04: Receipt reconciliation, substitutions and credits

Status: todo · Milestone: M1 · Epic: [FUL](../epics/e09-ful.md)

As a fulfiller, I photograph the vendor receipt, enter actual costs and substitutions, and the buyer is credited for differences.

## Acceptance criteria

- `ReceiptCapture` → FulfillmentLines with actual qty/weight and IRR cost; substitutions per buyer preference.
- `fulfillment.reconciled` posts COGS from the receipt; differences go to the wallet; overrun above 5% raises an alert.

## Decisions

D-20, D-08 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Unit for difference/credit maths; posting tests.
