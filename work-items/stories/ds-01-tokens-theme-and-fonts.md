# DS-01: Tokens, theme and fonts

Status: todo · Milestone: M0 · Epic: [DS](../epics/e01-ds.md)

As a designer or engineer, I use named tokens for colour, type, space and radius, and both apps look the same.

## Acceptance criteria

- CSS variables + Tailwind v4 theme from 04 §2–4 (brand, saffron, pomegranate, ink, surface, line, states).
- Inter + Vazirmatn self-hosted (woff2, subset), `font-display: swap`.
- Contrast checks pass AA for every text/background pair in the token table.

## Decisions

D-10, D-11 — see [decisions](../../docs/decisions.md).

## Tasks

- [DS-01-T01](../tasks/ds-01-t01-token-package-and-tailwind-preset.md): Token package and Tailwind preset

## Tests

- Visual snapshot of the token page; automated contrast test.
