# 02 — Compliance, Payments, FX and Connectivity

> **This is the gating document.** Nothing in it is legal advice. Per [D-18](decisions.md#proposed-decisions) we **build first** and run a **pre-prod legal gate** before production: every item marked ⚖️ needs written advice from sanctions counsel (US OFAC, and EU/UK where we sell) **before any real money moves**. The answers decide the legal entity, the bank, the payment rail and which buyers we can accept. Until the gate passes, `srmain` runs in test mode only (processor test keys, no live charges).

## 1. Sanctions — what we know and what we must ask

### 1.1 The landscape (high level)

- **US:** the Iranian Transactions and Sanctions Regulations (ITSR, 31 CFR Part 560) broadly prohibit US persons from exporting goods or **services** to Iran, and from facilitating such transactions. Some carve-outs exist: e.g. a general licence for **exporting** agricultural commodities, food and medicine, and rules on **noncommercial personal remittances**. Whether a business that collects USD abroad and buys and delivers **inside** Iran fits any carve-out is ⚖️ open. Assume **no**, until counsel says otherwise.
- **EU / UK:** sanctions are list-based (persons, entities, sectors), not a full embargo. Food is generally not restricted, but screening against asset-freeze lists is required, and banks de-risk heavily. ⚖️
- **Practical reality:** mainstream processors (Stripe, Adyen, PayPal, Braintree, Square) and most banks list sanctioned countries, Iran included, as restricted or prohibited in their terms. **If the processor decides our business breaches its terms, it will close the account and may hold the funds** (Stripe's terms allow a reserve or hold for months).
- **Our plan (D-19):** we still plan a mainstream card processor as the primary rail, because conversion matters most. We apply **truthfully**: the merchant application and website say the buyer pays abroad and the groceries are delivered in Iran. We **never** disguise the destination, split the business to hide it, or route around the processor's screening; that would turn a commercial risk into fraud. If the processor declines or later closes us, the rail-agnostic design ([§2](#2-payment-rails)) moves checkout to the next rail without a code change in the shop.

### 1.2 Questions for counsel (⚖️)

1. Which jurisdiction can the operating entity sit in, and serve which buyer jurisdictions (US persons in particular)?
2. Can a US-resident buyer legally pay for groceries delivered to family in Iran through us? Under what structure (e.g. a non-US entity, buyer self-certification, a personal-remittance framing)?
3. Which screening do we need: buyer KYC level, sanctions-list screening of buyers, recipients and Iranian suppliers (SDN and EU consolidated lists)?
4. Record-keeping obligations (5 years?), reporting, and refund rules.
5. Is accepting USDT/USDC on-chain acceptable for this entity, and what is the travel-rule exposure?
5a. Does our model fit the card processor's acceptable-use policy? Which processor and which entity country give the best chance of approval (the application is made after this answer, not before)?
6. Tax: VAT/sales tax in the buyer's country (digital/remote sale?), and corporate tax where the entity sits.

### 1.3 Controls we build anyway (cheap, and they protect us)

- **Sanctions screening** of buyers and recipients (name + DOB/country) against consolidated lists at signup and at first order. Hits go to manual review (Back Office queue).
- **Blocked categories:** nothing dual-use, no electronics, no fuel. Groceries and household basics only.
- **Velocity limits:** a cap on spend per buyer per month in M1, and on the number of distinct recipients.
- **Audit trail:** every order, payment, refund and price change is immutable and exportable.
- **Terms of service and buyer attestation** at checkout (country of residence, relationship to recipient), drafted by counsel.

## 2. Payment rails

Decision [D-19](decisions.md#proposed-decisions): **card processor primary, crypto fallback.**

| Option | How | Pros | Cons | Verdict |
|---|---|---|---|---|
| **A. Card processor: Stripe (or Adyen, Checkout.com, Paddle-style MoR if Stripe declines)** | Stripe Checkout / Payment Element + PaymentIntents; **Stripe Billing** for subscriptions; Radar for fraud; webhooks into our ledger | Best conversion; Apple Pay / Google Pay; cards on file make subscriptions simple; 3-D Secure; mature disputes tooling | Processor terms restrict Iran; account closure and fund holds are the main risk; chargebacks; ~3% fees | **Planned primary rail.** Apply only after the legal gate, with a truthful application |
| **B. Stablecoin checkout via our own Trustless Commerce** (`onchain-invoice`) | Buyer pays USDT/USDC on Tron, Base or BNB to a per-order invoice address; the sweeper settles to treasury | We own it; live on mainnet; no de-platforming; no chargebacks; low fees | Many buyers don't hold crypto; issuer-freeze risk; travel-rule/AML ⚖️ | **Fallback rail**, and the default for wallet top-ups by crypto-native buyers |
| **C. Bank transfer to the entity** (SEPA/SWIFT) | Manual reference matching | Familiar for older buyers; good for large prepaid plans | Bank de-risking, slow, manual reconciliation | Later, for prepaid plans ≥ 3 months |
| **D. Crypto on-ramp in checkout** | Card → USDC → our invoice | Card UX without our own card account | On-ramp KYC/terms likely restrict the Iran nexus ⚖️ | Only if A fails |
| **E. Prepaid gift codes / vouchers** via a partner | Buyer buys a code and redeems it | Decouples payment | Partner has the same problem | Later |

**Design consequence:** the Payments module is **rail-agnostic**. A `PaymentIntent` has a `rail` (card_stripe | crypto_invoice | bank_transfer | voucher | wallet), and each rail is an adapter behind one interface (`createIntent`, `confirm`, `refund`, `handleWebhook`, `listPayouts`). Checkout reads the enabled rails from settings; switching the primary rail is a config change, not a release.

### 2.0 Card rail details (Stripe adapter)

- **Checkout:** Stripe Payment Element embedded in our checkout (keeps our UX), PaymentIntents with `automatic_payment_methods`. 3-D Secure on by default. Idempotency key = our `payment_intent.id`.
- **Amounts:** we charge the order's USD snapshot total in minor units. Variable-weight top-ups and refunds go to the **wallet** by default (no extra card charges for cents).
- **Subscriptions:** **Stripe Billing is not the source of truth.** Our subscription engine decides the amount each cycle (packages flex with prices) and charges the saved card with an off-session PaymentIntent at T−72h. Stripe stores the card (SetupIntent / Customer); we store only the Stripe customer and payment-method IDs, never card data (PCI SAQ A).
- **Webhooks:** `/hooks/payments/stripe`, signature-verified, stored raw in `webhook_event`, processed idempotently by the worker: `payment_intent.succeeded/failed`, `charge.refunded`, `charge.dispute.*`, `payout.paid/failed`, `setup_intent.succeeded`.
- **Disputes:** a dispute opens a `dispute` record and an alert; ops attaches evidence (order, vendor receipt, POD photo, the buyer's gift message) and submits from the back office. Ledger: funds withdrawn on open, returned on win.
- **Payouts and exposure:** **daily automatic payouts** to the entity's bank account so the processor balance stays small; finance sees "balance held at processor" as a KPI and an alert when it exceeds a threshold (default $5k). If the account is closed, at most a few days of sales are held.
- **Fraud:** Radar rules (block high-risk, review mid-risk) + our own velocity limits ([§1.3](#13-controls-we-build-anyway-cheap-and-they-protect-us)).
- **Kill switch:** a setting disables the card rail instantly and shows the crypto rail and wallet balance in checkout.

### 2.1 Wallet (store credit)

- A buyer can hold **credit in their currency** (from top-ups, refunds, weight differences and referral rewards).
- Credit pays orders first. It is reported as a **liability** in finance (deferred revenue / customer balances).
- Top-up is the natural pattern for crypto and bank rails: pay once, consume across many deliveries and subscriptions. This makes recurring billing possible without a stored card.

### 2.2 Subscriptions

1. **Card on file (primary):** the saved card is charged off-session at T−72h by our subscription engine ([§2.0](#20-card-rail-details-stripe-adapter)). A failed charge retries (T−48h, T−24h), then falls back to the wallet, then skips the cycle with a notice.
2. **Wallet auto-debit:** for buyers on the crypto or bank rails, the cycle is debited from the wallet at T−72h, with a low-balance reminder 7 days ahead and an easy top-up.
3. **Prepaid periods** (1, 3 or 6 months) from the wallet, with a small discount.

## 3. FX and pricing

### 3.1 The problem

Costs are in **IRR** and move weekly (high inflation, and a free-market rate that can jump 10% in days). Revenue is in **USD**. Every order is an FX trade.

### 3.2 Model

- **`FxRate` table:** source, pair (USD/IRR, EUR/USD, …), rate, time, and kind (`market` = observed; `pricing` = the rate we use for prices, with a buffer).
- **Pricing rate = market rate × (1 − buffer)**, e.g. a 3% buffer, set by finance and editable over MCP with approval.
- **Sell price (USD) = round_nice( cost_IRR / pricing_rate × (1 + markup(category)) )**
- **Repricing job:** runs daily (or when the rate moves more than X%). It recomputes the sell prices, flags any item moving more than 8% for human review, and publishes new **price-list versions**. It never edits a price in place.
- **Price lock:** the cart shows prices from the active price list. At payment, the order **snapshots** each line's price, cost estimate and FX rate. The ledger records the order at the snapshot rate.
- **Realised FX:** when we convert treasury (USD/USDT → IRR through an exchanger) to fund fulfillers and pay vendors, the difference between the snapshot rates and the realised rate is booked as **FX gain/loss** (see [07-finance](07-finance.md)).

### 3.3 Treasury flow (to validate at the legal gate, ⚖️)

```
Card payments ─▶ Processor balance ─(daily payout)─▶ Entity USD/EUR bank account ─┐
Crypto payments ─▶ Treasury wallet ────────────────────────────────────────────────┤
                                                                                     ▼
                                Exchanger (USD/USDT → IRR) ─▶ Fulfiller float (IRR, per partner)
                                                                                     ▼
                                                   Vendor purchases in Iran (stores, apps) per order
```

- We hold **no stock**, so IRR is needed only to pay vendors for orders already sold ([D-20](decisions.md#proposed-decisions)).
- Each **fulfiller** (our operator or a partner) holds an **IRR float** advanced by us. Every vendor purchase is recorded with its receipt and draws the float down; finance tops it up weekly. The float is an asset (advance) in the ledger until receipts settle it ([07](07-finance.md)).
- Rule of thumb: **convert only for the next 7 days of orders**. Keep the rest in USD/USDT.

## 4. Iran operating constraints

| Constraint | Impact | Mitigation |
|---|---|---|
| **International internet disruption** (Iran has had multi-day shutdowns and heavy throttling) | Ops staff in Tehran may not reach a VPS in Europe. Recipients may not open tracking links. | (1) The **fulfiller PWA works offline**: the day's fulfillment orders are cached, and receipts and POD photos queue and sync later. (2) Recipients get **SMS** (domestic), not app links. (3) An optional in-Iran **edge mirror** of the ops API (M3, Q-09). (4) Downloadable daily manifests (PDF/CSV) as a last resort. |
| **Filtering** of some foreign domains and CDNs (Google Fonts, some Cloudflare ranges, etc.) | Assets fail to load for Iran-side users | **Self-host all fonts, icons and JS.** No third-party CDNs on the ops or recipient surfaces. Test from an Iranian network. |
| **Maps** | Google Maps is unreliable there | Use **Neshan** (Iranian map with API) for geocoding and the address pin on the Iran-side surfaces. OpenStreetMap tiles as fallback. |
| **SMS** | International SMS is unreliable or blocked | A domestic SMS provider (e.g. Kavenegar, Ghasedak) ⚖️ (paying an Iranian vendor). |
| **Fulfillment and couriers** | We own no warehouse and no riders ([D-20](decisions.md#proposed-decisions)) | Fulfillers place each order with a third-party vendor (supermarket, grocery app, local shop) that delivers it. Vendor APIs and courier apps (e.g. Alopeyk, Miare) may be integrated later to automate placement and tracking. |
| **Calendar** | Recipients think in the Jalali calendar | Show Jalali dates in the FA locale everywhere on the recipient and ops side. Store UTC + a timezone. |
| **Weekend** | Friday (and Thursday afternoon) | The delivery-day calendar is configurable per city, with a holiday calendar (Nowruz closure 1–4 Farvardin, Tasua/Ashura, etc.). |
| **Address format** | Free-text, landmark-based ("Kuche-ye X, Pelak 12, Vahed 3") | Structured fields + free text + map pin + postal code (10 digits) + courier notes. Phone call fallback. |

## 5. Privacy and data protection

- Buyers in the EU/UK → **GDPR** applies: lawful basis, data export and deletion, DPA with processors, and a records-of-processing doc.
- Recipient data (name, phone, address in Iran) is personal data of third parties. We collect the minimum, keep it purpose-limited and let the buyer delete it.
- Hosting: an EU VPS (existing vibed-infra host). Backups are encrypted. The PII columns (phone, address) are encrypted at the application level.
- No tracking pixels on the recipient pages.
