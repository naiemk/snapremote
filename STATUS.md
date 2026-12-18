# Status

| Milestone | Scope | State |
|---|---|---|
| M0 | Foundations: monorepo, money, db, schemas, api skeleton, CI, images, auth/RBAC/MCP | Done |
| M1 | Catalog, ordering, payments, fulfillment (first sellable slice) | In progress |
| docs/09 | v1 beta scope: 6 countries, 4 languages, IR pin + kill switch | Partly (recipients/areas/switch done) |
| M1.5 | Occasions, recurring, support inbox, CFO daily, alerts | Not started |
| M2 | Subscriptions, wallet, crypto rail, CFO close, referrals | Not started |
| Hardening | Security review, load, backups, runbooks, Lighthouse/axe | Not started |

## Merged
#1 scaffold, #2 auth/RBAC/tokens/audit/MCP, #3 web shells, #4 commerce data model, #5 dev deploy + e2e, #6 CLAUDE.md, #7 notifications, #8 payments (fake + PayPal, refunds, ledger), #9 recipients/areas/IR switch, #10 catalog/media/shop browse.

## Dev box
Deployed 2026-12-18 at 296e4d7, migrations 0000-0005 applied, e2e smoke 18/18. Hosts: shop|admin|ops|api.snapremote.57-131-150-182.sslip.io.

## Next
1. `m1/orders`: cart, checkout quote, orders, state machine (revenue recognition on delivered), fulfilment API, POD, tracking, reconcile cron. (in progress)
2. Shop cart/checkout UI + ops board UI.
3. Staff sign-in, then restore back-office mutations.
4. E2E money path on dev.

## Follow-ups

- DB roles: the app currently runs as the table owner, so append-only/no-delete triggers can be dropped by the app role. Hardening will split a migrate-owner role from a restricted app role.

## Payments follow-ups (M1 review)
- TODO: PAYMENT.CAPTURE.REVERSED/DENIED are audit-only (`payment.webhook_unapplied`). `payments` has no state column; add one plus a ledger reversal when disputes are scoped.
- TODO: schedule `reconcilePendingRefunds` (apps/api/src/payments/service.ts) in the worker; refunds left `pending` by a provider timeout are only resumed by a same-key retry or a webhook until then.
- TODO: the order state machine must call `postRevenueRecognition(tx, deliveryId)` when a delivery is delivered; refunds debit 4200 only after that entry exists.
- Deploy: non-dev starts now require PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID (the fake rail is dev-only).
## M1 catalog
- Catalog, media, public browse: done (API + MCP tools via the route registry).
- Dev seed: SEED_DEMO_CATALOG=1 with the seed CLI. Shop reads the API at runtime via INTERNAL_API_URL/API_URL (no next.config rewrites).

## Orders review fixes (m1/orders)
- A substitute that costs more than the original is recorded only: no extra charge is taken. A cheaper applied substitute refunds the difference once (key `sub:<itemId>`).
- A capture that lands on a cancelled or already-paid order is recorded (books match the processor), flagged `payment.orphan_capture`, and refunded in full; the reconcile cron sweeps any that failed.
- Cancel refunds are swept by the reconcile cron (`reconcileCancelRefunds`).
- Delivery tracking tokens are issued on demand; the NOT NULL column holds an `unissued:` placeholder until then.

- Staff sign-in (PR m1/staff-ops): email+password+TOTP via Better Auth twoFactor; backoffice forwards the session cookie to the API (host-only cookies, so admin/ops sessions are separate). `BACKOFFICE_API_TOKEN` is only a fallback when DEV_MODE=1 and no session. Dev admin: seed-cli with BOOTSTRAP_ADMIN_EMAIL/BOOTSTRAP_ADMIN_PASSWORD; enrol TOTP at first sign-in. Deferred: QR at enrolment, service-area windows/polygons, staff role edit/password reset, e2e run (needs E2E_STAFF_*).
