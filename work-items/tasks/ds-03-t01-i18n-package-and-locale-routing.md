---
id: DS-03-T01
title: i18n package and locale routing
story: DS-03
epic: ds
status: todo
---

# DS-03-T01 — i18n package and locale routing

## Spec

- ../../docs/03-ux.md §7
- ../../docs/04-design-system.md

## Possible

- `packages/i18n/*`
- `apps/shop/src/i18n/*`
- `apps/backoffice/src/i18n/*`

## Do

1. next-intl setup, message catalogs EN/FA, typed keys.
2. Jalali + Persian digit helpers; input parsing for Persian/Arabic digits.
3. Normaliser for Persian text used by search and phone/postcode inputs.

## Tests

Unit tests; e2e: switching to FA flips direction and digits.

## Done when

Both apps render in FA RTL with Jalali dates.
