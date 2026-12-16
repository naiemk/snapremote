# DS-02: Core components in Storybook

Status: todo · Milestone: M0 · Epic: [DS](../epics/e01-ds.md)

As an engineer, I compose screens from tested components instead of writing new ones.

## Acceptance criteria

- shadcn/ui components added and themed: Button, Input, Select, Checkbox, Radio, Switch, Dialog, Drawer (Vaul), Sheet, Tabs, Toast (Sonner), Tooltip, Badge, Card, Skeleton, Avatar, DropdownMenu, Command (cmdk), Table (TanStack).
- Commerce components: ProductCard, QuantityStepper, PriceTag (USD + struck-through), CartBar, DeliveryDayPicker, AddressCard, RecipientChip, GiftCardPreview, PackageCard, StatusTimeline, EmptyState.
- Every component has stories for LTR/RTL × light/dark and a keyboard-access check.

## Decisions

D-11 — see [decisions](../../docs/decisions.md).

## Tasks

- [DS-02-T01](../tasks/ds-02-t01-storybook-and-base-components.md): Storybook and base components
- [DS-02-T02](../tasks/ds-02-t02-commerce-components.md): Commerce components

## Tests

- Playwright visual snapshots of stories; axe checks in Storybook test runner.
