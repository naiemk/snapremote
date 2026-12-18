# Status

| Milestone | Scope | State |
|---|---|---|
| M0 | Foundations: monorepo, money, db, schemas, api skeleton, CI, images | In progress |
| M1 | Catalog, ordering, payments, fulfillment (first sellable slice) | Not started |
| M2 | Subscriptions, MCP, notifications, reporting | Not started |
| Hardening | Security review, load, backups, runbooks | Not started |

## PR stack

1. `m0/scaffold` - workspace, money, db, schemas, api, Docker, CI (this PR)

## Follow-ups

- DB roles: the app currently runs as the table owner, so append-only/no-delete triggers can be dropped by the app role. Hardening will split a migrate-owner role from a restricted app role.

## Payments follow-ups (M1 review)
- TODO: PAYMENT.CAPTURE.REVERSED/DENIED are audit-only (`payment.webhook_unapplied`). `payments` has no state column; add one plus a ledger reversal when disputes are scoped.
- TODO: schedule `reconcilePendingRefunds` (apps/api/src/payments/service.ts) in the worker; refunds left `pending` by a provider timeout are only resumed by a same-key retry or a webhook until then.
- TODO: the order state machine must call `postRevenueRecognition(tx, deliveryId)` when a delivery is delivered; refunds debit 4200 only after that entry exists.
- Deploy: non-dev starts now require PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID (the fake rail is dev-only).
## M1 catalog
- Catalog, media, public browse: done (API + MCP tools via the route registry).
- Backoffice /admin/catalog is READ-ONLY (needs BACKOFFICE_API_TOKEN). No staff sign-in exists, so no anonymous server actions: create/edit/publish/upload are API/MCP-only for now. Add editor forms once session auth lands.
- Dev seed: SEED_DEMO_CATALOG=1 with the seed CLI. Shop reads the API at runtime via INTERNAL_API_URL/API_URL (no next.config rewrites).
- TODO(staff sign-in): the back office uses a shared `BACKOFFICE_API_TOKEN`, so admin Settings/Areas are read-only (mutating server actions removed; changes go via API/MCP). Re-add the controls once staff sessions exist.

## Orders review fixes (m1/orders)
- A substitute that costs more than the original is recorded only: no extra charge is taken. A cheaper applied substitute refunds the difference once (key `sub:<itemId>`).
- A capture that lands on a cancelled or already-paid order is recorded (books match the processor), flagged `payment.orphan_capture`, and refunded in full; the reconcile cron sweeps any that failed.
- Cancel refunds are swept by the reconcile cron (`reconcileCancelRefunds`).
- Delivery tracking tokens are issued on demand; the NOT NULL column holds an `unissued:` placeholder until then.
