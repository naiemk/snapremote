# PAY-02: FX rates and price lists

Status: todo · Milestone: M1 · Epic: [PAY](../epics/e07-pay.md)

As the pricing approver, I publish a USD price list computed from IRR costs and today's pricing rate.

## Acceptance criteria

- FxRate (market/pricing) with sources and manual entry; buffer setting.
- Price list versions (draft → published → superseded); computed price = estimated IRR cost / pricing rate × (1 + markup), with rounding rules.
- Repricing job + review of moves above the threshold.

## Decisions

D-09 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Unit tests for the price formula; integration for publishing.
