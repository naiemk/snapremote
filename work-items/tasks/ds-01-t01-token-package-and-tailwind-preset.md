---
id: DS-01-T01
title: Token package and Tailwind preset
story: DS-01
epic: ds
status: todo
---

# DS-01-T01 — Token package and Tailwind preset

## Spec

- ../../docs/04-design-system.md §2–4

## Possible

- `packages/ui/src/tokens.css`
- `packages/config/tailwind/preset.ts`

## Do

1. Encode all colour tokens and the type scale as CSS variables, light and dark.
2. Tailwind v4 `@theme` mapping; logical properties (`ms-`, `me-`) only.
3. Self-host fonts with subsets; preload the two primary weights.

## Tests

Contrast test script over the token pairs.

## Done when

Token page in Storybook matches 04.
