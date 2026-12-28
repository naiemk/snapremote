# 06 — Back Office and MCP

## 1. Goals

1. A small team of **fulfillers** (our operators and contracted partners) can place **hundreds of deliveries a day** with third-party vendors from a phone, even on a bad connection. We hold no stock and run no riders ([D-20](decisions.md#proposed-decisions)).
2. **AI agents do the grunt work** (catalog entry, translations, photo cleanup, repricing proposals, order triage, daily reports) through MCP. Humans approve anything that touches money or the customer.
3. Everything is auditable: every change, by a human or an agent, lands in the audit log.

## 2. Modules

### 2.1 Ops home (`/ops`)

- KPI tiles for today: **to place** (with SLA breach count), placed, out for delivery, delivered, late, vendor failures, open issues, alerts by severity, fulfiller float balances.
- "Now" view: deliveries due in the next 48h by area, with a stacked bar of to place / placed / out / delivered.

### 2.2 Orders and deliveries

- A data table with saved views, filters (status, delivery date, area, fulfiller, vendor, recipient city, tag, payment rail, dispute), bulk actions (assign fulfiller, export the day's list).
- The detail side panel: an order timeline (events + notes + notifications sent), deliveries with lines and fulfillment results, the fulfillment order (vendor, ref, cost, receipt), payments, refunds and disputes, buyer and recipient cards, the gift message, POD.
- Actions: reschedule, cancel delivery, refund (rail or wallet), credit, resend SMS, edit address (before placement), reassign fulfiller, add a note, tag, escalate.

### 2.3 Fulfillment queue (manual drop-ship)

How a paid delivery becomes groceries at the door. See the flow in [03 F9](03-ux.md#f9--back-office-manual-fulfillment-persian-phone-first-offline-tolerant).

- **Creation:** `order.paid` creates one **fulfillment order** per delivery, with `deadline_at` = delivery date − vendor lead time (default: placed by 18:00 Tehran the day before), the shopping list in Persian, and an **estimated IRR cost** (from the catalog cost estimates at the order's snapshot).
- **Assignment:** unclaimed orders are visible to all fulfillers covering the area; a fulfiller claims, or an ops manager assigns. Auto-assignment by area and load in M2.
- **Placement:** the fulfiller places the order with a vendor outside our system (vendor app, phone, WhatsApp/Telegram, in person) and records the vendor, the vendor order ref, the promised time, and the payment method (fulfiller float, vendor credit account, or vendor app wallet).
- **Reconciliation:** per line: as ordered / adjusted (actual qty or weight) / substituted / missing; the **actual IRR total** and a **receipt photo** (required). The system computes the buyer credit (weight differences, missing lines, cheaper substitutes) and the cost variance. Variance above **10%** needs a reason and goes to the ops manager.
- **Substitutions:** follow the buyer's preference per line. A substitute priced above the original is not charged to the buyer.
- **Gift card:** the message is sent to the vendor to handwrite or print, or the fulfiller prints the A6 PDF at a print shop (by area). POD should show the card where possible.
- **Delivery tracking:** status from the vendor (manual updates in M1). POD: a photo from the vendor, or the recipient's SMS reply "1", or a fulfiller call note.
- **Re-placement:** a vendor failure re-opens the order as a new **attempt** with another vendor; the first attempt's cost (if any) stays on record.
- **Offline:** the claimed orders are cached; actions and photos queue and sync (see [05 §8](05-architecture.md#8-performance-and-offline)).

### 2.4 Vendors, fulfillers and floats

- **Vendors:** name, type (supermarket, grocery app, greengrocer, butcher, bakery, sweets shop), city, areas served, ordering channel, lead time, delivery fee, payment terms, rating (on-time %, accuracy %, cost variance), notes. Vendors are screened like any counterparty (05 `ScreeningCheck`).
- **Fulfillers:** staff or a **partner** (a person or small company under contract), areas, roles (`fulfiller`, `partner_admin`), fee per delivery, SLA stats.
- **Floats:** each fulfiller has an IRR **float account**. Finance tops it up (a transfer record + proof); each reconciled vendor purchase draws it down. The fulfiller sees a statement; finance sees all balances and the ageing of unreceipted spend. A float below the next 2 days of expected spend raises an alert.
- **Later (M3+):** vendor API/app integrations (where vendors offer them) to place and track automatically; an MCP agent may place orders with approved vendors under a spend cap.

### 2.5 Catalog

- **Products table:** search, filters (category, status draft/active/archived, missing image, missing FA, unavailable), inline edit of price and availability, bulk edit bar.
- **Product editor:** names and descriptions EN/FA; slug; categories; **variants** (unit type: piece, kg, g, pack; estimated weight; step); attributes (origin, organic, halal, brand); media (drag-to-reorder, set primary, alt text EN/FA); pricing (**estimated** cost IRR from typical vendor prices, markup rule, the computed USD price, override); **availability** (available / unavailable / seasonal, per city); SEO; status. No stock levels: we don't hold stock.
- **Import:** a CSV/XLSX template with column mapping, a dry-run preview (creates/updates/errors), commit. Photos: a bulk upload matched by SKU or filename, or an agent upload via MCP.
- **Review queue:** drafts created or edited by agents (or junior staff) wait for approval, with a diff view and bulk approve/reject.
- **Categories:** a drag-drop tree, with an icon/tile image and sort order.
- **Packages:** plan templates (size × tier × cadence), a weekly **content planner**: core items (guaranteed) + flexible slots (category + budget), a projected cost at the current FX vs. the price → **margin shown live**, publish for week N. Cost estimates are refreshed from actual vendor receipts (rolling median per variant per city).

### 2.6 Pricing and FX

- FX rates: the market feed + manual entry; the pricing rate with a buffer; a chart.
- Price lists per currency with versioning (draft → published → superseded). A diff vs. the current list. Publish needs `pricing_approver`.
- **Repricing review:** items whose computed price moves more than the threshold are listed with the old and new price, the cost and the margin. Approve all or one by one.

### 2.7 Cost estimates from receipts

- We have no purchasing or inventory. The **cost estimate** per variant comes from reconciled vendor receipts (rolling 14-day median per city), with a manual override.
- A weekly report lists the variants whose estimate moved more than 8%; they feed the repricing review ([§2.6](#26-pricing-and-fx)).

### 2.8 Alerts

Rule-based alerts with an inbox, severity, assignee, acknowledge/resolve, and channels (in-app, email, Telegram bot for staff, M2).

> "Alert from Groceri" in the brief is read as **operational alerts about groceries and orders**. Confirm in grilling (Q-14). With drop-ship, the key alerts are about **placement and vendors**, not stock.

| Alert | Default rule | Severity |
|---|---|---|
| Unplaced delivery | paid and not placed 4h after payment (working hours), or 2h before `deadline_at` | warn → critical at deadline |
| Unreconciled placement | placed, no receipt 24h after the promised time | warn |
| Cost overrun | actual vendor cost > estimate + 10% (per delivery), or > 5% across a day | warn |
| Vendor failure | a vendor cancels/fails; or a vendor's on-time % < 85% over 7 days | warn |
| Late delivery | not delivered by the end of the promised window | critical |
| No POD | delivered without a photo or recipient confirmation after 24h | warn |
| Failed attempt | any | warn |
| Fulfiller float low | float < next 2 days of expected spend | warn (finance) |
| Area overload | deliveries for a date > the area's configured daily cap | info → warn at 100% |
| Payment anomaly | card decline rate spike, underpaid/overpaid crypto, webhook signature failure, intent stuck > 2h | critical |
| Dispute opened | any card dispute/chargeback; evidence due in < 5 days | critical (finance) |
| Processor exposure | processor balance > threshold (default $5k), payout failed, or account status/capability change | critical (finance) |
| FX move | pricing-rate move > 5% in 24h | critical (finance) |
| Margin breach | package projected margin < floor; order line sold below cost | warn |
| Screening hit | a sanctions screening potential match | critical (compliance) |
| Complaint spike | > N issues per vendor, per area or per product per day | warn |
| Agent activity | an agent token over its write budget, or denied scope attempts | warn |

### 2.9 Customers and care

- Buyer 360: profile, screening status, wallet and transactions, orders, subscriptions, recipients, notes, issues.
- Issue/ticket: per delivery and line; type; evidence photos; resolution (credit, refund, redeliver); SLA timer. Macros (canned replies EN/FA).

### 2.10 Content

Home banners, rails (manual or rule: "seasonal", "best sellers"), occasion pages, FAQ. EN/FA with a preview.

### 2.11 Settings

Staff and roles, API tokens (MCP), notification templates (EN/FA, SMS length counter), areas/delivery days/holidays, payment rails (enable, primary, kill switch), business settings (cutoffs, fees, SLA and variance thresholds), and the audit log viewer.

## 3. Agent-first workflows (what we want automated)

| Workflow | Agent does | Human does |
|---|---|---|
| **Catalog onboarding** | Read a supplier sheet/photos → create draft products with EN/FA names and descriptions, categories, attributes → normalise photos → propose costs | Approve the review queue |
| **Translations** | Fill in the missing FA/EN fields across the catalog and templates | Spot-check, approve |
| **Weekly package planning** | Propose next week's flexible items by season, vendor availability, cost and margin target | Publish |
| **Repricing** | Explain the moves, propose overrides for "nice" prices | Approve the price list |
| **Daily ops digest** | Summarise yesterday: on-time %, placement SLA, cost variance, vendor issues, top complaints → post to the staff channel | Read |
| **Order triage** | Classify incoming issues, draft replies, propose credits within policy | Approve or send |
| **Fulfillment assist** | Suggest the best vendor per delivery (area, rating, cost); pre-fill the Persian order message to send to the vendor; read receipt photos (OCR) and pre-fill the reconciliation | Place the order; confirm the reconciliation |
| **Fulfillment watch** | Chase overdue placements and missing receipts; draft the buyer update for late deliveries | Act / send |
| **Dispute evidence** | Assemble the evidence pack (order, receipt, POD, messages) for a card dispute | Submit |
| **Finance close** | Pull the weekly P&L and the FX realised report, flag anomalies | Review |

## 4. MCP server

### 4.1 Transport, auth and safety

- **Endpoint:** `https://api.<domain>/mcp` (MCP Streamable HTTP). A local stdio wrapper (`npx snapremote-mcp`) for desktop clients is optional.
- **Auth:** `Authorization: Bearer <token>`. Tokens are created in Back Office → Settings → API tokens, with a name, an owner (staff user), **scopes**, an expiry, and an optional IP allow-list. They are stored hashed. OAuth 2.1 for MCP clients is an option for M2.
- **Scopes:** `catalog:read`, `catalog:write`, `media:write`, `pricing:read`, `pricing:propose`, `pricing:publish`, `fulfillment:read`, `fulfillment:write`, `vendors:write`, `orders:read`, `orders:write`, `customers:read`, `finance:read`, `alerts:read`, `alerts:write`, `reports:read`.
- **Safety tiers:**
  - **Read** tools: free (rate-limited).
  - **Draft** tools: the default for writes. They create drafts or proposals in the **review queue** and never go live without a human.
  - **Direct** writes: only for explicitly granted low-risk scopes (e.g. `fulfillment:write` for adding notes or marking a delivery placed with a vendor ref).
  - **Money-affecting** (publish prices, refunds, credits, cancel paid orders, float top-ups, dispute submission): **never directly over MCP in M1**. In M2, allowed only as "proposal → human approval". Exception (owner, 2026-12-27): a key the admin grants `pricing:publish` may publish a reviewed draft price list (`publish_price_list`). Extended (owner, 2026-12-28): such a key may also edit prices on a published list directly (`set_prices_bulk`, `set_variant_price`, `remove_variant_price`), so the catalog manager's agent has full control of the catalog. Every change is audited.
- **Every call** is logged to the audit log with the token, tool, args (PII redacted), result and diff. **Dry-run:** every write tool accepts `dryRun: true` and returns the planned diff.
- **Write budgets:** a per-token cap per hour (e.g. 500 draft writes), with an alert when exceeded.

### 4.2 Tool catalogue (v1)

All tools return structured JSON. List tools paginate with a `cursor`. Names follow `area.verb_noun`.

**Catalog**
| Tool | Scope | Description |
|---|---|---|
| `catalog.search_products` | catalog:read | Query by text (EN/FA), category, status, flags (missing_image, missing_fa) |
| `catalog.get_product` | catalog:read | Full product with variants, media, prices, availability, cost estimate |
| `catalog.list_categories` | catalog:read | The category tree |
| `catalog.upsert_product_draft` | catalog:write | Create/update a product as a **draft** (names, descriptions, attributes, variants, categories); match by SKU |
| `catalog.bulk_upsert_drafts` | catalog:write | Up to 200 drafts per call; returns per-row results |
| `catalog.submit_for_review` | catalog:write | Put drafts in the review queue with a note |
| `catalog.archive_product` | catalog:write | Draft-tier: creates an archive request |

**Media**
| Tool | Scope | Description |
|---|---|---|
| `media.request_upload` | media:write | Returns a presigned upload URL + media id (for agents with local files) |
| `media.upload_from_url` | media:write | Fetch an image from a URL (SSRF-guarded), store it, attach it to a product |
| `media.normalize` | media:write | Background removal → square pad → standard sizes; returns a before/after preview |
| `media.set_product_media` | media:write | Order, primary image, alt text EN/FA |

**Pricing**
| Tool | Scope | Description |
|---|---|---|
| `pricing.get_fx` | pricing:read | Current market and pricing rates, history |
| `pricing.propose_costs` | pricing:propose | Set IRR costs per variant (a proposal) |
| `pricing.simulate_price_list` | pricing:read | The computed prices + margin under the current/hypothetical FX and markups |
| `pricing.propose_price_list` | pricing:propose | Create a draft price list version for approval |

**Fulfillment / vendors**
| Tool | Scope | Description |
|---|---|---|
| `fulfillment.list_queue` | fulfillment:read | Fulfillment orders by status, area, deadline, fulfiller; overdue flags |
| `fulfillment.get` | fulfillment:read | One fulfillment order: shopping list, attempts, vendor, costs, receipt, POD (recipient PII masked) |
| `fulfillment.suggest_vendor` | fulfillment:read | Ranked vendors for a delivery (area, rating, cost history) |
| `fulfillment.draft_vendor_message` | fulfillment:read | The Persian order text to send to the vendor |
| `fulfillment.add_note` | fulfillment:write | A note on a fulfillment order |
| `fulfillment.mark_placed` | fulfillment:write | Record vendor + vendor ref + promised time (direct; no money moves) |
| `fulfillment.propose_reconciliation` | fulfillment:write | Pre-filled reconciliation from a receipt (OCR) for a human to confirm |
| `vendors.list` / `vendors.upsert_draft` | fulfillment:read / vendors:write | The vendor directory; new vendors are drafts until approved |

**Packages**
| Tool | Scope | Description |
|---|---|---|
| `packages.list_plans` | catalog:read | Plans and the current versions |
| `packages.propose_week_contents` | catalog:write | Propose the flexible items for week N with the projected margin |

**Orders / customers**
| Tool | Scope | Description |
|---|---|---|
| `orders.search` | orders:read | By status, delivery date, area, buyer, vendor, issue or dispute flag |
| `orders.get` | orders:read | Full order (PII masked unless `customers:read`) |
| `orders.add_note` | orders:write | An internal note |
| `orders.propose_resolution` | orders:write | Propose a credit/refund/re-placement for human approval |
| `payments.get_dispute` / `payments.draft_dispute_evidence` | finance:read / orders:write | Dispute details; an evidence pack draft for human submission |
| `customers.get` | customers:read | Buyer 360 (masked fields by default) |

**Ops / alerts / reports**
| Tool | Scope | Description |
|---|---|---|
| `alerts.list` / `alerts.ack` | alerts:read / alerts:write | The alert inbox |
| `reports.daily_ops` | reports:read | Yesterday/today ops metrics |
| `reports.pnl` | finance:read | P&L for a period (see [07](07-finance.md)) |
| `reports.query_metric` | reports:read | A named metric over a date range and dimensions (a whitelist, no raw SQL) |

**Resources** (MCP resources): `catalog://categories`, `docs://catalog-style-guide` (naming, photo rules, FA writing rules), `docs://pricing-policy`. Agents read the style guides so their drafts follow house rules.

**Prompts** (MCP prompts): `onboard_supplier_sheet`, `weekly_package_plan`, `translate_missing_fa`, `daily_ops_digest`, `place_with_vendor`, `reconcile_receipt`.

### 4.3 Implementation notes

- The tools are thin wrappers over the module service functions (the same code paths as the REST admin routes) → there is no second business-logic path.
- Tool input schemas reuse `packages/schemas` Zod definitions → JSON Schema.
- Contract test: a snapshot of the tool list and schemas; an e2e test that an agent token without a scope gets a structured `forbidden` error.
