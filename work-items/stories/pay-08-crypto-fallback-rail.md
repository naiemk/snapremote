# PAY-08: Crypto fallback rail

Status: todo · Milestone: M2 · Epic: [PAY](../epics/e07-pay.md)

As a buyer whose card is refused, I can pay with USDC/USDT instead.

## Acceptance criteria

- Trustless Commerce adapter behind the same interface: hosted invoice, signed webhook, polling fallback.
- Under/overpayment → wallet + alert; expiry releases holds.

## Decisions

D-08, D-19 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration with a fake chain; webhook replay tests.
