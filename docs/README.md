# Snapremote — Product & Engineering Design Pack

> Working name: **Snapremote**. The "Snap…" brand is kept on purpose, with its own trade dress (D-21).
> Status: **Draft v0.3 (2026-12-18)**. v0.3 adds the v1/beta scope in [09-v1-beta-scope.md](09-v1-beta-scope.md), which wins over older pages: six delivery countries, four languages, Iran kill switch, PayPal, mobile-first.
> v0.2 (2026-12-16): No code yet. v0.2 folds in: build first, legal review as a pre-prod gate (D-18); Stripe-like card processor as the primary rail (D-19); manual drop-ship fulfillment with no warehouse or riders (D-20).

## One-line pitch

Iranians abroad pay in USD/EUR/GBP. Their family in Iran gets fresh produce, meat and everyday groceries at the door: as a weekly or monthly **package**, or as a normal shopping basket, with a gift message and a photo proof of delivery.

## What we are building (three surfaces, one platform)

| Surface | Who | Purpose |
|---|---|---|
| **Shop** (user app) | Diaspora buyers (and their recipients, read-only tracking) | Browse, build baskets, subscribe to packages, manage recipients and addresses, pay, track and see proof of delivery |
| **Back Office** (ops) | Ops, catalog, fulfillment and customer care staff, plus **AI agents over MCP** | Catalog and media, pricing, orders, manual fulfillment with vendors (drop-ship), alerts, customer service |
| **Finance** (CFO) | Founders, finance | Revenue, COGS, margins, FX, cash, payables, subscriptions, unit economics, backed by a double-entry ledger |

## Documents

| # | Doc | Contents |
|---|---|---|
| 1 | [01-product.md](01-product.md) | Vision, business model, personas, packages, pricing, scope, phases, KPIs |
| 2 | [02-compliance-payments-fx.md](02-compliance-payments-fx.md) | **Gating risk.** Sanctions, payment rails, FX and price locking, Iran connectivity |
| 3 | [03-ux.md](03-ux.md) | Design references, information architecture, every key flow and screen, for mobile and desktop |
| 4 | [04-design-system.md](04-design-system.md) | Brand, colour, type, components, libraries, imagery and asset plan, RTL |
| 5 | [05-architecture.md](05-architecture.md) | Stack, monorepo, modules, data model, APIs, events, security, deploy on vibed-infra |
| 6 | [06-backoffice-and-mcp.md](06-backoffice-and-mcp.md) | Back-office features, alerts, and the MCP server tool catalogue |
| 7 | [07-finance.md](07-finance.md) | Ledger design, CFO dashboard, reports, metrics definitions |
| 8 | [08-roadmap.md](08-roadmap.md) | Milestones M0 to M4, with an epic map and exit criteria |
| — | [decisions.md](decisions.md) | Proposed decisions (D-xx) and **open questions for grilling** (Q-xx) |
| — | [../work-items/](../work-items/) | Epics, stories and tasks (same format as `browser-session-agent`) |

## How to use this pack

1. Grill [decisions.md](decisions.md) first. Several answers (payment rail, legal entity, fulfillment model, launch city) change scope.
2. The ticket tree under `work-items/` follows [08-roadmap.md](08-roadmap.md). Tasks are written out for **M0 (Foundations)** only. Later epics have stories, and get tasks when they start.
3. Each task names its spec section, the files it may touch, the steps, the tests, and "done when". It is sized for one PR.
