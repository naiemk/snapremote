# PAY-05: Disputes and evidence

Status: todo · Milestone: M1 · Epic: [PAY](../epics/e07-pay.md)

As finance, I see every chargeback, submit evidence before the deadline and know the outcome.

## Acceptance criteria

- Dispute model and state machine; `charge.dispute.*` webhooks; evidence pack (order, receipt, POD photo, recipient confirmation, gift message).
- Alert on open; deadline countdown; ledger postings for withdrawn funds, fees, won and lost.

## Decisions

D-19 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration with Stripe test disputes; posting tests.
