# DS-03: i18n, RTL, Jalali and Persian digits

Status: todo · Milestone: M0 · Epic: [DS](../epics/e01-ds.md)

As a Persian-speaking recipient or staff member, I see correct Persian text, digits and dates; as a buyer, I can toggle EN/FA.

## Acceptance criteria

- `packages/i18n` with EN/FA messages (next-intl), locale routing in both apps, `dir` set on `<html>`.
- Jalali formatting (date-fns-jalali) and Persian digits helpers; numbers in inputs accept both digit sets.
- A Persian text normaliser (ی/ي, ک/ك, ZWNJ) shared with search.

## Decisions

D-17 — see [decisions](../../docs/decisions.md).

## Tasks

- [DS-03-T01](../tasks/ds-03-t01-i18n-package-and-locale-routing.md): i18n package and locale routing

## Tests

- Unit tests for normaliser and digit conversion; e2e locale toggle.
