# Decisions and open questions

**D-xx** = proposed decisions (accept / change in grilling). **Q-xx** = open questions that block or shape work. Status: `proposed`, `accepted`, `rejected`, `open`, `answered`, `deferred`.

## Open questions (grill these first)

| ID | Question | Why it matters | Proposed answer | Blocks | Status |
|---|---|---|---|---|---|
| Q-01 | **Brand name?** "Snap…" is kept by owner's choice (2026-12-16). | Domain, trademark, SEO, trust | Keep "Snap…". Guardrail: our own logo, colours, wording and trade dress; never copy Snapp's. Trademark check in the pre-prod legal gate ([D-18](#proposed-decisions)) | DS-01 logo | answered |
| Q-02 | **Which payment rail(s)?** | Card processors restrict Iran-related business | **Card processor (Stripe or similar) is the planned primary rail**, behind the rail-agnostic interface; stablecoin checkout kept as fallback. See [D-19](#proposed-decisions) and [02 §2](02-compliance-payments-fx.md#2-payment-rails) | PAY, M1 | answered |
| Q-03 | **Legal entity and jurisdiction?** Who sells to the buyer, and who buys in Iran? | Sanctions exposure, tax, banking | **Deferred to the pre-prod legal gate** ([D-18](#proposed-decisions)). Working assumption: a non-US (likely EU) seller entity; Iranian partners under contract | Prod launch | deferred |
| Q-04 | **Counsel: is this exempt or licensable under OFAC ITSR / EU rules?** Is the card processor's acceptable-use policy met? | It could stop the business, or force a structure | **Deferred to the pre-prod legal gate** ([D-18](#proposed-decisions)): build first, get the counsel opinion before real money; the questions in [02 §1](02-compliance-payments-fx.md) | Prod launch | deferred |
| Q-05 | **Fulfillment model?** | Margin, quality control, capital | **Answered: drop-ship.** We only sell. Each delivery is placed manually by our operators or partner fulfillers with a third-party store/app in Iran. No warehouse, no stock. See [D-20](#proposed-decisions) | FUL | answered |
| Q-06 | **Courier model?** | Cost per drop, POD control | **Answered: no own riders.** The vendor delivers (its own couriers or a courier app). POD comes from the vendor or the recipient's confirmation | FUL, OPS | answered |
| Q-07 | **Package prices:** validate with real Tehran basket costs | The whole pricing grid | Price 3 baskets in Tehran this month; recompute the 3×3 grid at the target margin | PKG | open |
| Q-08 | **Currencies at launch?** | Price lists, display | USD only in M1 (pay in stablecoins). EUR, GBP, CAD display prices in M2 | PAY | open |
| Q-09 | **An in-Iran edge mirror** for the recipient tracking page and the ops PWA during international outages? | Resilience vs. legal/hosting risk in Iran | Not in M1. Offline PWA + SMS covers it. Revisit after the beta | M3 | open |
| Q-10 | **Managed Postgres later?** | Ops load, backups | Container on the VPS for M0–M2 with nightly off-site backups; revisit at M3 | — | open |
| Q-11 | **Allow buyers inside Iran (paying in IRR)?** | A different product, different payments (Shaparak), competition with Snapp Market | No. Out of scope until after M2 | — | open |
| Q-12 | **SMS provider in Iran:** Kavenegar or Ghasedak? And who holds the account? | Recipient comms are SMS-first | Kavenegar (API maturity), the account held by the Iranian partner | NTF | open |
| Q-13 | **Fixed-budget or fixed-content packages by default?** | Pricing stability vs. buyer clarity | Fixed-budget (the content flexes with prices; the core items are guaranteed) | PKG | open |
| Q-14 | **What is the "alert from Groceri"** in the brief? | Scope of the alerts module | Read as operational grocery/order alerts ([06 §2.8](06-backoffice-and-mcp.md#28-alerts)). If it is an external system or a vendor, tell us | OPS alerts | open |
| Q-15 | **Launch area?** | Which vendors can serve which cities | Tehran first, where the fulfillers know reliable vendors; add cities by vendor coverage, not by our capacity | FUL | open |
| Q-16 | **Do we accept refunds to the wallet only, or also to the rail?** | Liability, complexity, rail costs | Wallet by default; rail refunds on request for amounts ≥ $20 | PAY | open |
| Q-17 | **Data residency:** where does the VPS live (EU)? Is any data stored in Iran? | GDPR, the Iranian partner's access | EU VPS; the Iranian partner uses the back office through the web; no data stored in Iran | FND | open |
| Q-18 | **Gift message moderation?** | Abuse, embarrassment | A profanity filter + a staff review for flagged messages | CART | open |

## Proposed decisions

| ID | Decision | Rationale | Status |
|---|---|---|---|
| D-01 | **TypeScript monorepo** (pnpm + Turborepo), Node 22 | One language; shared schemas; the same as our other products | proposed |
| D-02 | **Modular monolith API** (Fastify) + a separate worker mode from the same image | Flexible enough to split later; cheap to run now | proposed |
| D-03 | **PostgreSQL** (not SQLite) with Drizzle | Money, ledger, concurrency, reporting | proposed |
| D-04 | **Two frontends:** shop (Next.js) and back office (Next.js), one design system | A separate staff hostname and security posture; shared components | proposed |
| D-05 | **pg-boss** for jobs + a transactional outbox; no Redis | Fewer moving parts | proposed |
| D-06 | **Better Auth** for buyers (email OTP, passkeys) and staff (2FA) | Self-hosted, no auth vendor dependency (sanctions-safe) | proposed |
| D-07 | **MCP over Streamable HTTP inside the api**, scoped tokens, draft-by-default writes, no money moves over MCP in M1 | Agents automate safely through the same service layer | proposed |
| D-08 | **Double-entry ledger** from day one; revenue recognised on delivery | A CFO view you can trust; wallets and deferred revenue are liabilities | proposed |
| D-09 | **USD is the contract price**; IRR costs; FX buffer; price snapshots on orders | The buyer sees a stable price; we carry FX risk in a controlled way | proposed |
| D-10 | **Self-host fonts, assets, maps tiles proxy**; no Google services in recipient paths | Iranian filtering | proposed |
| D-11 | **shadcn/ui + Radix + Tailwind**; no MUI or Ant | Ownable, RTL-capable, fast | proposed |
| D-12 | **Back office on its own hostname** via vibed-infra; fallback: served under `/ops` from the shop container | Verify the multi-UI support of vibed-infra in FND-03 | proposed |
| D-13 | **vibed-infra 0.9.x** with two products: `srtest` (staging) and `srmain` (production) | Same deploy model as onchain-invoice | proposed |
| D-14 | **UUIDv7 IDs, money in minor units (BIGINT), never floats** | Correctness | proposed |
| D-15 | **Recipient PII encrypted** at the application level | Recipients in Iran are the most sensitive people in the system | proposed |
| D-16 | **Mobile-first PWA** for M0–M2; native apps (Expo) at M3 | Speed; the PWA covers the offline ops needs | proposed |
| D-17 | **Persian is a first-class locale** (RTL, Jalali dates, Persian digits) in the recipient and ops paths; EN default for buyers with a toggle | Real users on both sides | proposed |
| D-18 | **Pre-prod legal gate.** Build the product now; before production (real money) get a sanctions/legal opinion (EU and US), pick the entity, and check the brand | The owner wants to avoid sanctions exposure but not block building. Nothing in `srmain` takes real payments until the gate passes | accepted |
| D-19 | **Card processor (Stripe or similar) as the primary rail**, via a `stripe` adapter: Checkout/PaymentIntents, Billing for subscriptions, Radar, disputes. Crypto rail as fallback. Daily payouts. The merchant application describes the business truthfully, including the Iran destination | Cards convert far better than crypto. Risk: processors prohibit sanctioned-country trade; the account can be closed and funds held. We never hide the destination; the rail-agnostic design lets us switch | accepted |
| D-20 | **Drop-ship, manual fulfillment.** We do the sales. A *fulfillment order* per delivery is placed by an operator or partner fulfiller with a third-party vendor in Iran; they record the vendor, vendor ref, actual IRR cost, receipt and POD. No warehouse, inventory, picking or riders | No capital in stock; launch fast; automate vendor placement later (vendor APIs, MCP agents) | accepted |
| D-21 | **Brand "Snap…" kept on purpose** with a distinct trade dress | Owner's decision. Risk: passing-off/trademark claims from Snapp; reviewed at the legal gate | accepted |
| D-22 | **Positioning: "send to friends and family anywhere we deliver"**; we take care of the family's needs, not a supermarket middleman. Vendors are hidden from customers | Coworker feedback; trust and brand | accepted |
| D-23 | **Languages: EN, SV, FA, TR.** Arabic not required. FA is RTL with Persian digits | Target buyers in SE, CA, US, AE, TR | accepted |
| D-24 | **Delivery countries: US, CA, SE, AE, TR, IR**, each with its own address schema, phone rules and catalog; countries are data | Pilot outside Iran first; Iran addresses still supported | accepted |
| D-25 | **Iran (and UAE) addresses use a map pin**; for IR the pin is mandatory. Recipients can confirm their own address by link | Free-form addresses; couriers need the location | accepted |
| D-26 | **Per-country kill switch in admin**; Iran is on for the pilot and switched off before wider launch until payments and legal allow it | Turn Iran off in one click | accepted |
| D-27 | **PayPal business account is the v1 checkout rail** (sandbox first), behind the rail interface; card processor kept as a backup. Supersedes D-19 for v1 | Account already open. Risk: Iran orders can get the account limited | accepted |
| D-28 | **Honest checkout**: no fake security claims or sample card brands; written payment terms | Coworker feedback | accepted |
| D-29 | **Free delivery above a per-country threshold** | Conversion | accepted |
| D-30 | **Smart substitution** of out-of-stock items, essentials first, with buyer-chosen rule; never charge more without consent | Fewer failed orders | accepted |
| D-31 | **Refund policy**: free cancel before vendor placement; perishables refunded only if wrong or damaged | Clarity; fewer PayPal disputes | accepted |
| D-32 | **Mobile-first everywhere**, including back office and fulfiller app; 360 px acceptance check in all four languages | Most users are on phones | accepted |

## Log

| Date | Change |
|---|---|
| 2026-12-15 | v0.1 drafted |
| 2026-12-16 | v0.2: legal review moved to a pre-prod gate (D-18); Stripe-like card rail primary (D-19); drop-ship manual fulfillment (D-20); "Snap…" brand kept (D-21). Q-01..Q-06 answered or deferred |
| 2026-12-18 | v0.3: v1/beta scope ([09](09-v1-beta-scope.md)): positioning (D-22), four languages (D-23), six delivery countries with per-country addresses (D-24, D-25), per-country kill switch with Iran on for the pilot (D-26), PayPal rail (D-27), checkout and policy changes (D-28..D-31), mobile-first (D-32) |
