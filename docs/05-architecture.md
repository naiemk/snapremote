# 05 — Architecture

## 1. Shape: a modular monolith, three surfaces, one platform

```
                      ┌─────────────────────── vps-edge (vibed-infra host gateway, TLS) ───────────────────────┐
 Buyers (abroad) ───▶ │ shop.<domain>     ──▶ shop     (Next.js, SSR + PWA)                                     │
 Recipients (IR) ───▶ │ shop.<domain>/t/* ──▶ shop     (ultra-light tracking page)                              │
 Staff + fulfillers ▶ │ ops.<domain>      ──▶ backoffice (Next.js: Ops + Catalog + Finance, role-gated, PWA)     │
 AI agents ─────────▶ │ api.<domain>/mcp  ──▶ api      (MCP Streamable HTTP, token-scoped)                       │
 Apps/web ──────────▶ │ api.<domain>/api  ──▶ api      (REST /api/v1, OpenAPI)                                   │
 Payment rails ─────▶ │ api.<domain>/hooks──▶ api      (webhooks: Stripe, Trustless Commerce, SMS DLR)           │
                      └──────────────────────────────────────────────────────────────────────────────────────────┘
                                   api ──┬── PostgreSQL 17 (data, jobs, outbox, ledger)
                                worker ──┤── Object storage (S3-compatible: MinIO on the VPS, or R2) + imgproxy
                                         └── External: Stripe, Trustless Commerce API, SMS (IR), email, Neshan, sanctions lists
```

- **One backend codebase** (`apps/api`), two run modes from **one image**: `api` (HTTP + MCP) and `worker` (jobs, schedulers). This is the same pattern as the Trustless Commerce sweeper image with different `command`s.
- **Two web apps:** `shop` (public, SEO, buyer) and `backoffice` (staff: Ops, Catalog, Finance as role-gated modules). They are separate deployables so the staff app can sit on its own hostname, with stricter CSP, optional IP/geo rules and no SEO surface. "Three applications in one" = three products on one platform, one database and one design system.
- **Flexible by construction:** modules talk through **service interfaces and domain events**, never through each other's tables. Any module (e.g. fulfillment, or finance) can later be split out into its own service without rewriting callers.
- **Native apps later** (Expo / React Native, M3) reuse `packages/sdk`, `packages/schemas` and the design tokens. Until then: an installable PWA.

## 2. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Language | **TypeScript** everywhere, Node 22 LTS (24 when the base images move) | Same as `onchain-invoice` / `browser-session-agent`; one language for agents and humans |
| Monorepo | **pnpm workspaces + Turborepo** | Cached builds/tests, `turbo run test --filter=...` |
| Web | **Next.js** (current stable, App Router, React Server Components), `output: standalone` | SSR/ISR for the catalog SEO; route handlers only for BFF needs |
| UI | Tailwind v4 + shadcn/ui + Radix + Vaul + Sonner + TanStack Query/Table (see [04 §5](04-design-system.md#5-component-libraries)) | Shared in `packages/ui` |
| API | **Fastify** + `fastify-type-provider-zod` → **OpenAPI 3.1** | Fast, plugin-based modules; schemas shared with the frontends |
| ORM / DB | **Drizzle ORM** + **PostgreSQL 17** (`pg_trgm`, `unaccent`, `pgcrypto`) | SQL-first, typed, plain migrations (`drizzle-kit`). Postgres, not SQLite: concurrency, money, ledger, reporting |
| Jobs / scheduling | **pg-boss** (Postgres-backed queue + cron) | No Redis to run. Transactional outbox → pg-boss |
| Auth | **Better Auth** | Email OTP / magic link, passkeys, OAuth (Google/Apple, M2), TOTP 2FA for staff, sessions, organisation/roles |
| MCP | `@modelcontextprotocol/sdk` (Streamable HTTP) mounted in the api at `/mcp` | Reuses the service layer; see [06](06-backoffice-and-mcp.md) |
| Object storage | S3 API: **MinIO** container on the VPS (M1), or Cloudflare R2 | Presigned uploads; private bucket for POD photos |
| Images | **imgproxy** container | On-the-fly resize/format (AVIF/WebP), signed URLs |
| Email | React Email templates + **Postmark** or **Resend** | EN/FA templates, transactional only |
| SMS (Iran) | Adapter: Kavenegar / Ghasedak | ⚖️ see [02](02-compliance-payments-fx.md) |
| Payments | Adapters: **Stripe** (`stripe` Node SDK: PaymentIntents, SetupIntents, Payment Element, disputes, payouts) primary; **Trustless Commerce** (`POST /api/invoices`, webhook/poll) fallback; a `fake` rail for dev/e2e | Rail-agnostic `PaymentIntent`; see [02 §2](02-compliance-payments-fx.md#2-payment-rails) |
| Search | Postgres FTS (`simple` config + a Persian normaliser) + `pg_trgm` fuzzy | Meilisearch later if relevance needs it |
| Maps | MapLibre GL + Neshan API (geocode / reverse) | Service areas stored as GeoJSON; point-in-polygon in the app. Used to suggest vendors, not to route riders |
| Observability | pino JSON logs, OpenTelemetry traces, **Sentry** (or self-hosted GlitchTip), uptime checks | Request IDs from the gateway down to SQL |
| Testing | Vitest (unit), Testcontainers Postgres (integration), Playwright (e2e + visual), Storybook | |
| CI/CD | GitHub Actions → GHCR → vibed-infra OIDC pull | Same pipeline as `onchain-invoice` (see §9) |

## 3. Repository layout

```
snapremote/
├─ apps/
│  ├─ shop/                 Next.js buyer app (+ /t/[token] recipient tracking)
│  ├─ backoffice/           Next.js staff app: /ops, /ops/catalog, /finance, fulfiller PWA
│  └─ api/                  Fastify app; entry points: src/main-api.ts, src/main-worker.ts
│     └─ src/modules/
│        ├─ identity/       users, staff, sessions, roles, api tokens
│        ├─ customers/      buyers, recipients, addresses, preferences
│        ├─ compliance/     screening, attestations, limits
│        ├─ catalog/        products, variants, categories, media, content, availability flags
│        ├─ pricing/        price lists, rules, fx rates, repricing
│        ├─ cart/           carts, cart deliveries
│        ├─ ordering/       orders, deliveries, lines, state machines
│        ├─ payments/       intents, rails (stripe, crypto, fake), saved methods, refunds, disputes, payouts, wallet
│        ├─ subscriptions/  plans, packages, cycles, customisation
│        ├─ fulfillment/    fulfillment orders, attempts, vendors, fulfillers, floats, receipts, POD
│        ├─ areas/          cities, service areas, delivery days/windows, cutoffs, holidays
│        ├─ notifications/  templates, channels (email, sms, push), preferences
│        ├─ alerts/         rules, evaluations, inbox
│        ├─ ledger/         accounts, journal, posting rules
│        ├─ reporting/      read models / materialised views for finance & ops
│        ├─ audit/          append-only audit log
│        └─ mcp/            tool registry → calls module services
├─ packages/
│  ├─ ui/                   design tokens, shadcn components, Storybook
│  ├─ schemas/              Zod schemas (API contracts, forms) — single source of truth
│  ├─ sdk/                  typed API client generated from OpenAPI
│  ├─ db/                   Drizzle schema + migrations + seed
│  ├─ money/                Money type (minor units), FX math, rounding rules
│  ├─ i18n/                 messages EN/FA, Jalali helpers, Persian normaliser
│  ├─ emails/               React Email templates
│  └─ config/               eslint, tsconfig, tailwind preset
├─ deploy/                  vibed-infra: srtest/ + srmain/ templates, overlays, package.sh, compose (local)
├─ docs/                    this pack
├─ work-items/              epics / stories / tasks
├─ assets/                  brand + licensed imagery inventory
└─ .github/workflows/       ci.yml, docker.yml
```

**Module rules** (enforced with `eslint-plugin-boundaries` or `dependency-cruiser`):

1. A module exposes `index.ts` (its service interface + event types). Other modules import only that.
2. A module owns its tables. No cross-module joins in writes. Reporting uses read models/views.
3. Cross-module side effects go through **domain events** (outbox) or an explicit service call in the same transaction, when atomicity is required (e.g. ordering + payments + ledger at payment confirmation).

## 4. Domain model

### 4.1 Core entities (ERD, abridged)

```
Buyer 1─* Recipient 1─* Address *─1 ServiceArea *─1 City
Buyer 1─1 Wallet 1─* WalletTxn
Buyer 1─* Cart 1─* CartDelivery 1─* CartLine *─1 Variant
Buyer 1─* Order 1─* Delivery 1─* OrderLine *─1 Variant
                    Delivery *─1 Recipient, *─1 Address(snapshot), delivery_date + window, 0..1 GiftMessage
                    Delivery 1─* DeliveryEvent ; 0..1 ProofOfDelivery
Order 1─* PaymentIntent 1─* PaymentAttempt ; Order 1─* Refund ; PaymentIntent 0..1─* Dispute
Buyer 1─* SavedPaymentMethod (rail, processor customer id, pm id, brand, last4) ; ProcessorPayout
Buyer 1─* Subscription *─1 PackagePlan ; Subscription 1─* SubscriptionCycle ─1 Order
PackagePlan 1─* PackageVersion 1─* PackageItem (core | flexible, category budget)
Product 1─* Variant ; Product *─* Category ; Product 1─* Media
PriceList (currency, version, status) 1─* Price (variant, amount_minor) ; PricingRule ; FxRate
Delivery 1─1 FulfillmentOrder *─1 Fulfiller (staff | partner) ; FulfillmentOrder 1─* FulfillmentAttempt *─1 Vendor
FulfillmentAttempt (vendor_ref, placed_at, promised_at, actual_cost_irr, receipt media) 1─* FulfillmentLine
FulfillmentLine (→ OrderLine, outcome: as_ordered|adjusted|substituted|missing, actual_qty, weight_g, substitute_variant, cost_irr)
Vendor (store | app | bakery | butcher; city, areas served, rating, notes) ; Fulfiller 1─1 FloatAccount 1─* FloatTxn
LedgerAccount 1─* JournalLine *─1 JournalEntry (source_type, source_id)
AlertRule 1─* Alert ; AuditLog ; ApiToken (scopes) ; StaffUser (roles)
ScreeningCheck (subject: buyer|recipient|vendor|fulfiller, result, reviewed_by)
```

### 4.2 Conventions

- **IDs:** UUIDv7 (time-ordered) as primary keys. Human references are separate: `SR-24-000123` orders, `D-…` deliveries.
- **Money:** `amount_minor BIGINT` + `currency CHAR(3)`. IRR is stored in rials (no decimals). **Never a float.** All arithmetic goes through `packages/money`.
- **Snapshots:** an order line snapshots the name (EN/FA), unit, price, estimated cost (IRR), the FX rate id and the price-list version. A delivery snapshots the address. A history never changes when the catalog changes.
- **Soft delete** for catalog and customers (`archived_at`). **No delete** for orders, payments, ledger and audit.
- **Timestamps** in UTC (`timestamptz`). Delivery dates and cutoffs are evaluated in `Asia/Tehran`.
- **PII encryption:** recipient phone and address lines are encrypted at the application level (libsodium sealed box, key from env). The search index holds only normalised, non-sensitive fields; phone lookups use a hash.

### 4.3 State machines

**Order** (aggregate status is derived from its deliveries):
```
draft → awaiting_payment → paid → in_progress → completed
               │                 └→ partially_refunded / refunded
               └→ expired (payment window elapsed) / cancelled
```

**Delivery:**
```
scheduled → to_place → placed_with_vendor → reconciled → out_for_delivery → delivered
     │          │              │ └→ vendor_failed → to_place (re-place with another vendor)
     │          │              └→ failed_attempt → rescheduled → …
     └──────────┴→ cancelled (before placement: full refund to wallet/rail; after: per policy)
```

**FulfillmentOrder:** `open → claimed → placed → reconciled (receipt + actual cost) → closed (delivered + POD)`, with `attempts` for re-placement. A `deadline_at` = delivery date − vendor lead time drives the SLA alerts.

**PaymentIntent:** `created → pending (card action / invoice issued) → confirmed | underpaid | overpaid | expired | failed`; for cards, `requires_action` (3-D Secure) sits inside `pending`. Underpaid and overpaid (crypto) differences go to the wallet, with an ops alert.

**Dispute:** `opened (funds withdrawn) → evidence_submitted → won | lost`. Mirrors Stripe `charge.dispute.*`.

**SubscriptionCycle:** `upcoming → customisable → locked (cutoff) → charged → order_created → delivered | skipped | payment_failed`.

Transitions live in one function per machine (`transition(entity, event) → entity'`), unit-tested over the whole matrix. Every transition writes an event + an audit row.

## 5. API design

- **REST** at `/api/v1`, JSON, OpenAPI 3.1 generated from the Zod route schemas. `packages/sdk` is generated from it (e.g. `openapi-typescript` + `openapi-fetch`).
- **Auth:** a session cookie for the web apps (Better Auth, `SameSite=Lax`, `Secure`). **Bearer API tokens** (hashed, scoped, expiring) for MCP/agents and integrations.
- **Idempotency-Key** header is required on POSTs that create orders, payments, refunds, credits, fulfillment placements or float transactions. Stored 24h.
- **Pagination:** a cursor (`?cursor=&limit=`). **Filtering:** a small, explicit query DSL per list endpoint.
- **Errors:** RFC 9457 problem+json with a stable `code` (e.g. `date_unavailable`, `area_not_served`, `price_changed`, `card_declined`).
- **Concurrency:** optimistic locking (`version` column) on carts, products and subscriptions. `409` with the current version.
- **Webhooks in:** `/hooks/payments/stripe` (Stripe-Signature, tolerance 5 min), `/hooks/payments/trustless-commerce`, `/hooks/sms/dlr`, later `/hooks/vendors/:provider`. They are verified (HMAC/signature), stored raw, and processed asynchronously.
- **Rate limits:** per IP on public endpoints, per token on MCP.

Example surface (abridged):

```
GET  /api/v1/catalog/categories            GET  /api/v1/catalog/products?category=&q=
GET  /api/v1/catalog/products/:slug        GET  /api/v1/packages
GET  /api/v1/areas/check?lat=&lng=         GET  /api/v1/delivery-dates?area=&from=
POST /api/v1/carts  PATCH /api/v1/carts/:id  POST /api/v1/carts/:id/deliveries
POST /api/v1/checkout/quote                POST /api/v1/orders            (Idempotency-Key)
POST /api/v1/orders/:id/payment-intents    GET  /api/v1/orders/:id
GET  /api/v1/payment-methods  POST /api/v1/payment-methods/setup-intent  DELETE …/:id
GET  /api/v1/recipients  POST …  PATCH …   POST /api/v1/recipients/:id/addresses
POST /api/v1/subscriptions  PATCH /api/v1/subscriptions/:id  POST …/:id/skip  …/:id/pause
GET  /api/v1/wallet  POST /api/v1/wallet/top-ups
GET  /api/v1/track/:token                  (public, recipient)
/api/v1/admin/*                            (staff, RBAC-checked per route)
```

## 6. Events and jobs

**Transactional outbox:** a domain change + an `outbox` row in the same transaction → a dispatcher pushes it to pg-boss → the handlers are idempotent (keyed by event id).

| Event | Handlers |
|---|---|
| `order.paid` | ledger.postRevenueDeferral, fulfillment.createFulfillmentOrders, notifications.orderConfirmed (buyer + recipient SMS), compliance.postPaymentCheck |
| `fulfillment.placed` | alerts.clearUnplaced, notifications (timeline only) |
| `fulfillment.reconciled` | ledger.postCOGS (from the vendor receipt; relieves the fulfiller float), wallet.computeWeightDifference, alerts.costOverrun |
| `fulfillment.vendor_failed` | alerts.raise, fulfillment.reopen |
| `delivery.delivered` | ledger.recogniseRevenue, wallet.creditWeightDifference, notifications.delivered (+POD), reviews.requestRating |
| `delivery.failed_attempt` | alerts.raise, notifications.buyer |
| `payment.confirmed / underpaid / overpaid` | ordering.markPaid, wallet.adjust, ledger.postCashReceipt (to processor balance or treasury wallet) |
| `dispute.opened / closed` | ledger.postDispute, alerts.raise, care.createCase |
| `payout.paid / failed` | ledger.postPayout (processor balance → bank), alerts on failure |
| `price_list.published` | cache.revalidate (Next.js tags), alerts.bigMoves |
| `fx_rate.observed` | pricing.maybeReprice, alerts.fxMove |
| `subscription_cycle.cutoff` | subscriptions.lock, payments.chargeSavedMethod (card off-session → wallet fallback) |

**Cron (pg-boss schedules):** FX fetch (hourly) · repricing (daily 06:00 Tehran) · subscription cycle generation (hourly) · cutoff locks · low-balance reminders · fulfillment SLA sweep (every 10 min) · processor balance check (hourly) · Stripe event reconciliation (daily, catches missed webhooks) · payment-intent expiry · nightly reporting materialisation · nightly backups check · sanctions-list refresh (daily).

## 7. Security and roles

| Role | Can |
|---|---|
| `owner` | Everything, incl. roles, API tokens, finance settings |
| `admin` | Everything except owner-only settings |
| `ops_manager` | Orders, deliveries, fulfillment queue (all areas), vendors, fulfillers, areas, customers (no finance settings) |
| `catalog_editor` | Products, categories, media, packages, price drafts (publish needs `pricing_approver`) |
| `pricing_approver` | Publish price lists, approve repricing |
| `fulfiller` | Fulfillment queue for their areas: claim, place, reconcile, POD; sees recipient contact only for claimed orders; own float statement |
| `partner_admin` | A partner company's fulfillers and their queue/stats (no other partners' data) |
| `care_agent` | Customer view, notes, credits up to a limit, refunds up to a limit |
| `finance` | Finance module, ledger, reports, treasury, float top-ups, dispute evidence; read-only on ops |
| `agent:*` | An API-token principal with explicit scopes (see [06 §4](06-backoffice-and-mcp.md#4-mcp-server)) |

- Staff accounts need **2FA** (TOTP or passkey). Sessions are short (12h); re-auth for sensitive actions (refund > limit, publish prices, create a token).
- **Back office hostname is separate.** CSP is strict; `X-Frame-Options: DENY`.
- **Secrets** only in `.env` on the VPS (the vibed-infra convention: never overwrite `.env` on re-install). `.env.*.example` has placeholders only.
- **Audit log:** an append-only table (who, principal type human/agent, action, entity, before/after diff, IP, user-agent, request id). It is visible in Back Office, and filterable per agent token.
- **OWASP:** Zod validation at the edge, parameterised SQL (Drizzle), output encoding (React), SSRF guard on `media.upload_from_url` (an allow-list of schemes, private IPs blocked, a size cap), upload content sniffing, rate limits.
- **Backups:** nightly `pg_dump` + MinIO bucket sync → encrypted (restic) to off-site storage; a restore drill each milestone.

## 8. Performance and offline

- Shop: catalog pages are statically rendered with ISR, revalidated by tag on `price_list.published` and `product.updated`. Target **LCP < 2.0s on 4G**, JS < 170 KB on the home route.
- The recipient page `/t/[token]`: server-rendered, no client JS beyond ~5 KB, under 30 KB total, Persian system fonts fallback.
- Back office fulfiller PWA: TanStack Query persisted to IndexedDB; a **mutation queue** for status changes, receipt and POD uploads with retry and background sync; offline banner; conflict rule: the server wins on status, the client wins on POD media.
- Images: imgproxy with `srcset`, AVIF/WebP, a blur placeholder.

## 9. Deployment — vibed-infra

Same model as `onchain-invoice` (vibed-infra **0.9.x**, the host gateway under `~/services/gateway`, the shared `vps-edge` network, GHCR images, OIDC instant pull):

| Product (vibed name) | Role | Example host |
|---|---|---|
| `srtest` | staging | `test.<domain>` (shop), `ops.test.<domain>`, `api.test.<domain>` |
| `srmain` | production | `<domain>`, `ops.<domain>`, `api.<domain>` |

**Images** (`ghcr.io/naiemk/…`): `snapremote-api` (api + worker by command), `snapremote-shop`, `snapremote-backoffice`.

**Templates** per product under `deploy/<product>/templates/`: `vibed-infra-config.yml`, `api-config.yaml`, `ui-config.yaml`, `nodes-config.yaml`. The four-YAML contract:

- `api` → the api container, port 8080, health `/api/health`.
- `ui` → the shop container (Next.js standalone, port 3000).
- `nodes` → the **worker** + **postgres** + **minio** + **imgproxy** + **backoffice** via the overlay `docker-compose.workers.yml` (the same overlay trick `onchain-invoice` uses for bundler/wallet-deployer). ⚠ **Verify in FND-03:** whether vibed-infra 0.9 can route a second hostname (`ops.`) to a nodes-overlay container through `gateway.sites[]`. If not, options: (a) serve the backoffice from the shop container under `/ops` with a host-based rewrite, or (b) add multi-UI support upstream in vibed-infra. This is decision D-12.
- **Postgres on the VPS** (M1) as a container with a named volume and nightly backups. A move to managed Postgres is an option at M3 (Q-10).

**Pipeline** (`.github/workflows/docker.yml`, modelled on `onchain-invoice`): `pnpm i` → lint/typecheck/unit → `deploy/package.sh` drift check → build + push images (`pr-<n>`, `:main`) → compose smoke (`api` + `shop` + `postgres`) → Playwright e2e → on `main`: OIDC `notify-vps-pull.py` → staging auto-updates. **Production** pins a release tag and is promoted by hand.

**Migrations:** run by the api container on start (`drizzle-kit migrate` with an advisory lock). Only forward-compatible migrations (expand → migrate → contract) so that rolling update is safe.

**Local dev:** `deploy/docker-compose.yml` runs postgres, minio, imgproxy, mailpit, api, worker, shop and backoffice. `pnpm dev` runs the apps with hot reload against the compose infra. Seed data gives you a realistic Tehran catalog (~100 SKUs with images), 3 service areas with vendors and a fulfiller, 2 buyers with recipients, and package plans.

## 10. Testing strategy

| Level | What | Where |
|---|---|---|
| Unit | money/FX math, pricing rules, state machines, delivery-date rules, weight/substitution credit, ledger posting rules | Vitest, in each package/module |
| Integration | module services against real Postgres (Testcontainers), outbox → handlers, idempotency | `apps/api/test/integration` |
| Contract | OpenAPI snapshot; SDK compiles; MCP tool schemas snapshot | CI |
| E2E | the golden flows F1, F2, F5, F8, F9 (see [03](03-ux.md)) on compose, with the `fake` rail and Stripe test mode (stripe-mock / test clocks for subscriptions) | Playwright |
| Visual | Storybook stories LTR/RTL × light/dark | Playwright screenshots |
| Finance invariants | ∑debits = ∑credits per entry; trial balance zero; wallet balance = ledger account balance | Property tests + a nightly job alert |

Money, auth and ledger changes get a `reviewer` (Opus) review before merge, per the global rules.
