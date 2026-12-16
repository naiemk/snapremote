# Work items

Epics → stories → tasks, in the same format as browser-session-agent `work-items/`.

- **Epic** (`epics/`): outcome, risks, stories, task table, spec pointers.
- **Story** (`stories/`): an "As …, I …" line, acceptance criteria, decisions, tasks, tests.
- **Task** (`tasks/`): YAML frontmatter, spec, possible files, numbered steps, tests, done-when.

Tasks exist for the M0 epics (FND, DS, ID). FIN-01 and CMP-01 also start in M0 and are broken down when they are picked up. Stories for later milestones are broken into tasks just before the milestone starts, after grilling ([decisions](../docs/decisions.md)).

Status values: `todo`, `doing`, `review`, `done`, `blocked`.

| Epic | Title | Starts | Stories | Tasks |
| --- | --- | --- | --- | --- |
| [E00 FND](epics/e00-fnd.md) | Foundations & deploy | M0 | 4 | 9 |
| [E01 DS](epics/e01-ds.md) | Design system, brand, i18n/RTL | M0 | 4 | 4 |
| [E02 ID](epics/e02-id.md) | Identity, accounts and RBAC | M0 | 4 | 5 |
| [E03 RCP](epics/e03-rcp.md) | Recipients and addresses | M1 | 4 | 0 |
| [E04 CAT](epics/e04-cat.md) | Catalog and media | M1 | 5 | 0 |
| [E05 SHOP](epics/e05-shop.md) | Browse and search | M1 | 5 | 0 |
| [E06 CART](epics/e06-cart.md) | Cart, checkout, multi-delivery and gifting | M1 | 5 | 0 |
| [E07 PAY](epics/e07-pay.md) | Payments (Stripe primary, crypto fallback), FX and wallet | M1 | 8 | 0 |
| [E08 PKG](epics/e08-pkg.md) | Packages and subscriptions | M1 | 4 | 0 |
| [E09 FUL](epics/e09-ful.md) | Manual drop-ship fulfillment | M1 | 8 | 0 |
| [E10 NTF](epics/e10-ntf.md) | Notifications and tracking | M1 | 4 | 0 |
| [E11 OPS](epics/e11-ops.md) | Back-office operations, care and alerts | M1 | 4 | 0 |
| [E12 MCP](epics/e12-mcp.md) | Agent automation (MCP) | M1 | 4 | 0 |
| [E13 FIN](epics/e13-fin.md) | Ledger and CFO | M1 | 5 | 0 |
| [E15 CMP](epics/e15-cmp.md) | Compliance and trust | M1 | 4 | 0 |
