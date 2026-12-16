# PAY-06: Payouts, exposure and kill switch

Status: todo · Milestone: M1 · Epic: [PAY](../epics/e07-pay.md)

As the CFO, our processor balance is paid out daily and I am alerted if too much sits there.

## Acceptance criteria

- Daily payouts; ProcessorPayout records reconciled to the bank; held/reserve tracking.
- Exposure alert above $5k (setting); kill switch turns a rail off and shows the next rail in checkout.

## Decisions

D-19 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: payout reconciliation; kill switch e2e.
