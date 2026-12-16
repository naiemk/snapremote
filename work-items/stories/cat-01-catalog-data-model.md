# CAT-01: Catalog data model

Status: todo · Milestone: M1 · Epic: [CAT](../epics/e04-cat.md)

As the catalog manager, I model products with variants, units, attributes and EN/FA content.

## Acceptance criteria

- Product, Variant (SKU, unit: piece/kg/g/pack, est. weight, step, barcode), Category tree, Attribute, Media.
- Status draft/active/archived; optimistic locking; EN/FA fields with completeness flags.

## Decisions

D-14 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration tests for the model and constraints.
