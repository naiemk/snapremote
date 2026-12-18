# Status

| Milestone | Scope | State |
|---|---|---|
| M0 | Foundations: monorepo, money, db, schemas, api skeleton, CI, images, auth/RBAC/MCP | Done |
| M1 | Catalog, ordering, payments, fulfillment (first sellable slice) | In progress |
| docs/09 | v1 beta scope: 6 countries, 4 languages, IR pin + kill switch | Mostly done (PayPal sandbox pending credentials) |
| M1.5 | Occasions, recurring, support inbox, CFO daily, alerts | Not started |
| M2 | Subscriptions, wallet, crypto rail, CFO close, referrals | Not started |
| Hardening | Security review, load, backups, runbooks, Lighthouse/axe | Not started |

## Merged
#1 scaffold, #2 auth/RBAC/tokens/audit/MCP, #3 web shells, #4 commerce data model, #5 dev deploy + e2e, #6 CLAUDE.md, #7 notifications, #8 payments (fake + PayPal, refunds, ledger), #9 recipients/areas/IR switch, #10 catalog/media/shop browse, #11 status, #12 orders API, #13 shop checkout, #14 demo service areas, #15 staff sign-in + ops/admin screens, #16 delivery-window ids, #17 staff post-2FA redirect, #18 uploads perms (compose `user:`) + staff e2e, #19 refunds UI + admin finance, #20 status, #21 refund e2e fix, #22 onboarding/refund policy/phone/country picker, #23 CI concurrency (no stale `:main` images), #24 IR map pin + tile proxy + recipient confirm link + ops badge, #25 tile proxy hardening + payments test de-flake.

## Dev box
Deployed 2026-12-18 after #25; e2e 28/28 (E2E_REQUIRE=1) incl. buyer checkout, ops fulfilment + POD, partial refund + ledger, onboarding/policies in 4 languages, recipient address confirm. Hosts: shop|admin|ops|api.snapremote.57-131-150-182.sslip.io.
- E2E staff: account e2e-ops@example.com (ops + finance; finance added by direct DB insert, no audit row). Credentials in `~/.config/snapremote/e2e-staff.env` on the dev machine (never commit/print).
- Run: `cd apps/e2e && set -a && . ~/.config/snapremote/e2e-staff.env && set +a && E2E_DOMAIN=snapremote.57-131-150-182.sslip.io npx playwright test --workers=1` (staff tests need the paid order checkout.spec creates).
- sr-api runs as host uid 1001 so it can write ./uploads.

## Next
1. M1.5: occasions, recurring orders, support inbox, CFO daily view, basic alerts.
2. PayPal sandbox once credentials are in the server .env.
3. Test gaps: declined/pending refunds, idempotency conflict, IRR (zero-decimal) display, server-side refund caps, address-changed badge and pin picker UI.

## Follow-ups
- Tiles: in-memory cache per API instance (fine for one instance). Ledger e2e check is skipped when a refund stays pending. API phone validation message is English-only.
- #15 deferred: TOTP QR, area window/polygon editing, staff role edit + password reset, POD preview, finance price-list listing.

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
