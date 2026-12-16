# Epic: E01 DS — Design system, brand, i18n/RTL

Status: todo · Starts: M0

## Outcome

`packages/ui` holds the tokens, Tailwind preset and shadcn-based components from 04, documented in Storybook in EN/LTR and FA/RTL, light and dark. Both apps use it. i18n (EN/FA), Jalali dates and Persian digits work end to end, with self-hosted fonts.

## Risks

- "Snap…" name is kept on purpose (D-21); the trade dress must stay distinct.
- RTL bugs hide in icons, carousels and drawers; test every component in RTL.
- No Google Fonts or CDNs: Iranian filtering (D-10).

## Stories

- [DS-01](../stories/ds-01-tokens-theme-and-fonts.md): Tokens, theme and fonts (M0)
- [DS-02](../stories/ds-02-core-components-in-storybook.md): Core components in Storybook (M0)
- [DS-03](../stories/ds-03-i18n-rtl-jalali-and-persian-digits.md): i18n, RTL, Jalali and Persian digits (M0)
- [DS-04](../stories/ds-04-brand-assets-and-imagery-pipeline.md): Brand assets and imagery pipeline (M1)

## Tasks

| Task | Story | Status |
| --- | --- | --- |
| [DS-01-T01](../tasks/ds-01-t01-token-package-and-tailwind-preset.md) | DS-01 | todo |
| [DS-02-T01](../tasks/ds-02-t01-storybook-and-base-components.md) | DS-02 | todo |
| [DS-02-T02](../tasks/ds-02-t02-commerce-components.md) | DS-02 | todo |
| [DS-03-T01](../tasks/ds-03-t01-i18n-package-and-locale-routing.md) | DS-03 | todo |

## Spec pointers

- docs/04-design-system.md
- docs/03-ux.md
- docs/decisions.md (D-10, D-11, D-17)
