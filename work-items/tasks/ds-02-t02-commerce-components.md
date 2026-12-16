---
id: DS-02-T02
title: Commerce components
story: DS-02
epic: ds
status: todo
---

# DS-02-T02 — Commerce components

## Spec

- ../../docs/04-design-system.md §6
- ../../docs/03-ux.md §5

## Possible

- `packages/ui/src/commerce/*`

## Do

1. Build the commerce components with mock data; prices use `packages/money` formatting.
2. QuantityStepper supports piece and weight steps (e.g. 250 g).
3. DeliveryDayPicker shows Jalali + Gregorian dates and unavailable days disabled with a reason.

## Tests

Visual snapshots + unit tests for formatting.

## Done when

Mobile home wireframe from 03 can be assembled from these components in a story.
