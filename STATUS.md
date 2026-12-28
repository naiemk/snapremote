# Status

| Milestone | Scope | State |
|---|---|---|
| M0 | Foundations: monorepo, money, db, schemas, api skeleton, CI, images, auth/RBAC/MCP | Done |
| M1 | Catalog, ordering, payments, fulfillment (first sellable slice) | Done (PayPal sandbox pending credentials) |
| docs/09 | v1 beta scope: 6 countries, 4 languages, IR pin + kill switch | Mostly done (PayPal sandbox pending credentials) |
| M1.5 | Occasions, recurring, support inbox, CFO daily, alerts | Done (alert push delivery pending) |
| M2 | Subscriptions, wallet, crypto rail, CFO close, referrals | Done: subscriptions, MCP orders/reports/proposals, wallet + backoffice panel, crypto rail, reconciliation/close/manual JEs, CFO dashboard, web push, disputes, reviews/referrals. Left: follow-ups below |
| Hardening | Security review, load, backups, runbooks, Lighthouse/axe | Not started |

## Merged
#1 scaffold, #2 auth/RBAC/tokens/audit/MCP, #3 web shells, #4 commerce data model, #5 dev deploy + e2e, #6 CLAUDE.md, #7 notifications, #8 payments (fake + PayPal, refunds, ledger), #9 recipients/areas/IR switch, #10 catalog/media/shop browse, #11 status, #12 orders API, #13 shop checkout, #14 demo service areas, #15 staff sign-in + ops/admin screens, #16 delivery-window ids, #17 staff post-2FA redirect, #18 uploads perms (compose `user:`) + staff e2e, #19 refunds UI + admin finance, #20 status, #21 refund e2e fix, #22 onboarding/refund policy/phone/country picker, #23 CI concurrency (no stale `:main` images), #24 IR map pin + tile proxy + recipient confirm link + ops badge, #25 tile proxy hardening + payments test de-flake, #26 status, #27 occasion + content pages, #28 CFO daily view, #29 support inbox + customer 360, #30 restore product page, #31 review follow-ups (CFO orphan join, care reply replay, refund edge tests), #32 alerts engine + ops inbox + admin thresholds, #33 subscriptions (recurring orders, pay link, ops resume), #34 status, #35 MCP orders/notes/proposals (human-approved refunds/credits) + daily ops/P&L/metric reports, #36 wallet + store credits (top-up, pay from wallet, care credits, promo expiry, split-payment cancel refunds), #37 status, #38 backoffice wallet panel, #39 crypto fallback rail, #40 daily reconciliation + period close + manual JEs, #41 crypto review follow-ups, #42 CFO dashboard + exports, #43 web push + notification preferences, #44 disputes + evidence, #45 reviews + referral rewards, #46 reconciliation on worker start + alerts e2e, #47 web-push named import (API boot crash), #48 CI import smoke for the compiled API, #49 search (0018), #50 vendors + placement + receipts/COGS + overrun alert (0019), #51 weekly packages (0020), #52 search e2e fix, #53 compliance: sanctions screening + holds, limits, policies/attestation, live-mode gate (0021), #54 e2e staff session reuse, #55 API-computed orderable delivery dates, #56 package add uses orderable dates, #59 compliance follow-ups (0022), #60 shop policy accept + hold banner, #61 admin screening queue + sanctions import + restricted flag + ops view, #62 e2e policy accept, #63 order-time policy enforcement + subscription pause/email + held-orders route, #64 ops held-orders page, #65 unpaid-order expiry sweeper (TTL in settings, admin-only), #66 search test flake, #67 status, #68 gift message/card/hide prices (CART-03), #69 self-service profile/export/deletion (ID-04), #70 OTP mailbox + fake-rail holes closed, #71 hardening (PG rate limits, push SSRF, CSRF, headers), #72 e2e mailbox + OTP 10/min, #73 trustless-commerce.com subdomains, #74 api SHOP_BASE_URL/CARE_EVIDENCE_HOSTS, #75 direct-to-MX mail with DKIM, #76 Google sign-in, #77 warm home/family hub, #78 guest checkout, #79 crypto removed from site (rail off unless CRYPTO_RAIL_ENABLED=1), #80 hypermarket home/product card, #81 search e2e, #82 basket-first checkout, #83 checkout polish, #84 checkout e2e, #85 country pill + Persian cities, #86 Iran grocery catalog (14 cats, 117 products, generated art), #87 art polish + ART_VERSION regen, #88 IR listing 500 + shop assets 404, #89 agent catalog tools (find_products, edit_catalog_item, set_prices_bulk, create_price_list copy) + docs/mcp-agent-guide.md, #90 Jalali dates in FA (shared formatDate in packages/i18n) + sticky pay bar above bottom nav, #91 alerts e2e de-flake, catalog-art dead code, turmeric/chili art (ART_VERSION 3).

Migrations on main: 0000..0028 (latest 0028_checkout). Next free number: 0029. When rebasing a migration, run `npx drizzle-kit generate` in packages/db afterwards: it must say "No schema changes".

## Dev box
Live hosts (2026-12-27): khonevadeh.com (shop), admin., ops., api.khonevadeh.com. Old trustless-commerce shop/admin/ops hosts 301 to them; sr-api.trustless-commerce.com still proxies; sslip hosts still served (e2e). PayPal webhook must move to https://api.khonevadeh.com/v1/webhooks/paypal (user, in the PayPal dashboard). Deploy: `ssh ovh-vps '~/services/snapremote/deploy.sh'`.
- Catalog agent token `catalog-agent` (prefix sr_hKoxqAb1; catalog:read/write, pricing:read/propose) in `~/services/snapremote/catalog-agent-token.txt` (mode 600) on the VPS. Agents edit draft price lists only; since #100 an admin may grant pricing:publish to a key, which lets it publish a draft list and, since #101, edit live prices directly.
- ChatGPT colleague key `chatgpt-colleague` (prefix sr_SperB0JS, id 1cef6509…, expires 2027-03-27): all 27 agent job scopes, no tokens:manage, no human-only scopes. In `~/services/snapremote/chatgpt-agent-key.txt` (mode 600), with the ready ChatGPT URL `https://sr-api.trustless-commerce.com/mcp/k/<key>` (#95). Must be re-entered in ChatGPT after the domain move. A first mint (prefix sr_tkOHHrny) was revoked unused.
- Pricing: every country is charged in EUR (no FX); each of SE, CA, US, AE, TR, IR has its own EUR price list (owner drafts in prod, publishing is a human step in admin → Pricing). Legacy "Demo USD" stays live until then; USD orders, ledger and wallets are history and stay USD. Migration 0030 moved open carts, package prices and delivery pricing to EUR. Unpriced (IR): bread, salt, honey, jam, economy rice, kashk.
Deployed 2026-12-19 after #65; e2e 37 passed, 4 skipped, 0 failed. After #53: same (staff sign in once via auth.setup.ts). Earlier: after #44, 35 passed, 3 skipped (E2E_REQUIRE=1). After #25 it was 28/28 (E2E_REQUIRE=1) incl. buyer checkout, ops fulfilment + POD, partial refund + ledger, onboarding/policies in 4 languages, recipient address confirm. Hosts: shop|admin|ops|api.snapremote.57-131-150-182.sslip.io.
- E2E staff: account e2e-ops@example.com (ops + finance; finance added by direct DB insert, no audit row). Credentials in `~/.config/snapremote/e2e-staff.env` on the dev machine (never commit/print).
- Run: `cd apps/e2e && set -a && . ~/.config/snapremote/e2e-staff.env && set +a && E2E_DOMAIN=snapremote.57-131-150-182.sslip.io npx playwright test --workers=1` (staff tests need the paid order checkout.spec creates).
- sr-api runs as host uid 1001 so it can write ./uploads.

## Next
1. Compliance: done (#59-#64). fa/sv/tr compliance strings need a native-speaker check.
2. Story gaps: cat-04, cart-03, cart-05, rcp-03, rcp-04, ful-06, ful-07, pay-03, pay-06, id-03, id-04, ntf-03, ds-02, fnd-04, mcp-02, mcp-03, pkg-04.
3. M2 follow-ups (list below).
   - Follow-up: `disable_country` blocks payOrder but not wallet/other capture paths or paid-order fulfilment; review whether capture should also check `countries.enabled`.
4. PayPal sandbox once credentials are in the server .env.
5. Test gaps: IRR (zero-decimal) display, address-changed badge and pin picker UI, subscription roll-forward and cart-ownership guard, a CI check that catches deleted shop routes.
6. Hardening (see milestone table).

## Follow-ups
- Alerts: push delivery (email/Telegram) not built; inbox only. Remaining docs/06 §2.8 rules not yet added.
- Subscriptions: failure email reuses the payment_failed template; a dedicated template is pending.
- Local integration runs: run test files with `--no-file-parallelism` when they share one TEST_DATABASE_URL server (auth-mcp can flake otherwise). CI uses a container per file.
- Tiles: in-memory cache per API instance (fine for one instance). Ledger e2e check is skipped when a refund stays pending. API phone validation message is English-only.
- #15 deferred: TOTP QR, area window/polygon editing, staff role edit + password reset, POD preview, finance price-list listing.

- Wallet (#36): no backoffice wallet panel yet (API/MCP only); no sweep that releases wallet holds on abandoned partly-paid orders; no chargeback alert for top-ups; no wallet-vs-ledger 2000 reconciliation job. Short cancel refunds are flagged (`delivery.cancel_refund_short`) for a human to settle.
- Proposals (#35): the concurrent-approve test does not force different payments; the cumulative care-cap test is satisfied by the early check.
- DB roles: the app currently runs as the table owner, so append-only/no-delete triggers can be dropped by the app role. Hardening will split a migrate-owner role from a restricted app role.

- Disputes (#44): flags are never cleared (a currency_mismatch/amount_exceeds_payment alert stays open after a win); the refund cap trigger does not count lost disputes; a wallet credit with no orderId is not checked against open disputes.
- Referrals (#45): the reward promo lot is matched by wallet + created_at + amount (add a source_transaction_id column); a refund after a reward does not void it automatically; a buyer with no orders has no row for the claim lock.
- Live price edits (#101): a key with pricing:publish + fulfillment:write could lower a substitute's live price before `record_substitution`, inflating the auto-refund (it uses the substitute's current price); add an alert or a human gate for large substitution refunds. Live edits do not bump price_lists.version (bumping would re-rank lists in `pricingLists`), so an order's priceListVersion does not pin exact prices; the order line's unitPriceMinor does.
- Deploy: when chaining `deploy.sh | tail`, use `set -o pipefail`, or an unhealthy API is reported as success (happened after #43).

## Finance controls (m2/fin-controls)
- Daily reconciliation, period close and manual journal entries (migration 0014_fin_controls; main's journal skips 0013, the merger renumbers). `reconcilePendingRefunds` was already scheduled every 5 min in the worker (stale TODO removed).
- TODO: a real `ProcessorBalanceSource` (PayPal balances API); the default mirrors the ledger.

## Payments follow-ups (M1 review)
- TODO: PAYMENT.CAPTURE.REVERSED/DENIED are audit-only (`payment.webhook_unapplied`). `payments` has no state column; add one plus a ledger reversal when disputes are scoped.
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
- Fulfillment (#50): no alert when a delivered order has no receipt; FX band too wide and not exposed as a route/MCP/audit; receipt race untested; any media id accepted as a receipt (orphan uploads); vendor.update audit has no "before"; substitution still allowed when reconciled; cost_overrun has no time window; no 7000 FX line and the 1300 funding side is missing; overrun check excludes the fee and is off when the estimate is null.
- Packages (#51): past-week re-check untested; no alert when a package becomes invalid; cart can show unpublished package prices.
- Search (#49): reindexes lazily on the read path (move to the pg-boss worker); anonymous product requests have no rate limit.
- Compliance (#53-#63): settings PUT reads before the FOR UPDATE lock (concurrent PUTs can lose an update); no e2e for a held order or policy checkbox seeding; merged skeletons (Mohammad/Mahmoud) add review noise.
- Order expiry (#65): partial-wallet test doesn't exercise the post-lock re-check; no test for locked-intent skip or continue-after-failure; no buyer email on expiry; manual sweep doesn't log the partial-payment count.
- Jalali (#90): dates printed raw (e.g. deliveryDate strings) are still Gregorian. Pay bar fix reasoned from CSS, not screenshot-verified.
- Checkout (#83 LOW 2): no test covers the NOT EXISTS / isNull(packagePlanId) guard on the package-only delivery delete.
- Worktrees: some .claude/worktrees contain root-owned files from Docker test runs and cannot be removed without sudo.
