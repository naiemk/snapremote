# 01 — Product

## 1. Problem

About 4 million Iranians live abroad (US, Canada, Germany, UK, Sweden, Netherlands, Turkey, UAE, Australia and more). Many support parents and relatives at home. Today they:

- send money through informal exchangers (hawala/sarraf). This is slow, opaque and risky, and the money loses value fast under 30–45% yearly inflation;
- cannot see whether the money became food on the table;
- cannot "do the shopping" for an elderly parent who struggles to go to the market;
- have no easy way to send a gift on Nowruz, Yalda, birthdays or Mother's Day.

## 2. Solution

A grocery delivery service in Iran, sold and paid for abroad.

- **Pay abroad** in a hard currency (USD first, then EUR, GBP and CAD). Card (Stripe or similar) is the planned primary rail, stablecoins the fallback ([D-19](decisions.md#proposed-decisions)).
- **Deliver in Iran through vendors, drop-ship style** ([D-20](decisions.md#proposed-decisions)): we sell; our fulfillers place each order with a trusted local store or grocery app, which delivers it. No warehouse, no stock, no riders of our own. Fresh produce, meat and poultry, dairy, bread and the common pantry items.
- **Packages:** curated weekly or monthly boxes, by family size and budget, as a one-off or a subscription.
- **Normal shopping:** an à-la-carte basket, like Instacart or Snapp Market.
- **Many recipients:** one buyer can support parents, a grandmother and a sibling, each at their own address.
- **Gifting:** a printed message card per delivery, gift-wrap and occasion themes.
- **Trust:** a photo **proof of delivery** (POD), the recipient's confirmation, and a receipt that lists the items, the actual weights and the substitutions.

## 3. Personas

| Persona | Description | Key needs |
|---|---|---|
| **Sara, the diaspora buyer** (primary) | 34, software engineer in Toronto. Supports her parents in Shiraz and her grandmother in Tehran. Busy, phone-first, English UI (reads Persian). | Set it up once, and it repeats. Knows that it arrived. Fair, transparent price in CAD/USD. |
| **Reza, the occasional gifter** | 52, in LA. Sends something for Nowruz and birthdays. | Gift boxes, a message card, delivery on a set date |
| **Maman Mahin, the recipient** | 68, in Tehran. Phone with SMS, maybe a smartphone. Persian only. | Knows who sent it, when it comes, and can call someone if it is wrong. No app needed. |
| **Fulfiller (Tehran)** — our operator or a contracted partner | Takes each paid delivery, places it with a vendor (store, supermarket app), pays from an IRR float, uploads the receipt, chases delivery. Android phone. Persian UI. | A clear queue with deadlines, the shopping list, the vendor list per area, quick receipt/POD photo upload, works on a bad connection |
| **Catalog manager** | Keeps products, prices and photos current. | Bulk upload, fast photo handling, and **AI agents doing the grunt work** |
| **Customer care** | Handles "wrong item" and "late" cases, for both buyer and recipient. | One timeline per order, refunds and credits, macros |
| **Finance / CFO** | Founder or finance lead | Cash, margin, FX exposure, COGS, payables, cohorts |
| **AI agent** | Claude or another agent over MCP | Scoped tools, safe writes, an audit trail |

## 4. Business model

### 4.1 Revenue lines

1. **Product margin.** Vendors sell to us at retail or negotiated IRR prices; we sell in USD. Target **gross margin of 25–35%** after FX.
2. **Delivery fee.** A flat fee per delivery, waived on packages and on baskets above a threshold.
3. **Service fee.** A small percentage per order, shown in the price breakdown. Optional: it can be folded into prices.
4. **Subscriptions.** Weekly or monthly packages at a 5–10% discount against à la carte. These drive retention and predictable purchasing.
5. **Gift add-ons.** Premium card, wrapping, flowers and sweets (shirini) on occasions.
6. **Later:** prepaid wallet top-ups (float), corporate gifting (diaspora companies), and a referral programme.

### 4.2 Cost lines

COGS = vendor cost per order in IRR, including the vendor's delivery fee · fulfiller fees (per order or salary) · gift cards/printing (via vendor or a print partner) · payment processing and crypto conversion · FX spread · SMS · cloud · marketing (diaspora communities, Instagram, Telegram).

### 4.3 Pricing principle: "the dollar price is the contract"

- The buyer sees and pays a **fixed price in their currency**. The FX rate and IRR costs are our problem.
- Catalogue prices are kept in IRR cost, and the sell price is derived through **pricing rules** (cost × FX × markup, rounded to "nice" prices). See [02 §3](02-compliance-payments-fx.md#3-fx-and-pricing).
- **Variable-weight items** (meat, watermelon) are sold at an estimated weight. The difference is settled from the **vendor receipt**: we refund to the wallet, or absorb up to +10%. We never charge after payment unless the user turns on "allow top-up".

## 5. Packages (the core product)

### 5.1 The matrix

| | **Essential** (budget) | **Standard** | **Premium** |
|---|---|---|---|
| **Small** (1–2 people) | Weekly ~$25 · Monthly ~$90 | Weekly ~$40 · Monthly ~$145 | Weekly ~$65 · Monthly ~$230 |
| **Family** (3–4) | Weekly ~$40 · Monthly ~$145 | Weekly ~$65 · Monthly ~$235 | Weekly ~$100 · Monthly ~$360 |
| **Large** (5+) | Weekly ~$55 · Monthly ~$200 | Weekly ~$90 · Monthly ~$325 | Weekly ~$140 · Monthly ~$500 |

The prices are placeholders, to be validated with real Tehran basket costs (Q-07).

### 5.2 Package types

- **Fixed-budget box (recommended default).** The buyer pays a fixed USD price. We guarantee the **core items** (rice, oil, eggs, chicken, dairy) and fill the rest with seasonal produce up to the value. FX and price moves are absorbed into the "seasonal" part. The content is shown before dispatch and confirmed in the receipt.
- **Fixed-content box.** An exact list. The price can change between cycles, and the buyer is told 48h before the charge.
- **Customise.** Swap or remove items within the same category budget, up to the cutoff (e.g. 24h before the delivery day). Add à-la-carte items to a package delivery ("add-ons").
- **Themed and occasion boxes:** Nowruz (haft-sin items, ajil, shirini), Yalda (pomegranate, watermelon, ajil), Ramadan/Iftar, a "Mother's Day" bouquet + sweets, a newborn/family support box.
- **Dietary flags:** diabetic-friendly (low sugar), no red meat, vegetarian.

### 5.3 Subscription mechanics

- Cadence: weekly, bi-weekly or monthly, with a fixed delivery weekday and a time window (as the vendor allows).
- Billing: the saved card is charged before each cycle (T−72h), or the wallet is debited, or it is prepaid (1, 3 or 6 months, with an extra discount).
- Controls: pause, skip next, change size or tier, change recipient or address, cancel (self-serve, two taps, no dark patterns).
- Reminders: before cutoff ("customise this week's box"), before the charge, and after delivery (POD + rate it).

## 6. Recipients, addresses and gifting

- A buyer has **many recipients** (name, relationship, phone, preferred language, notes like "call my brother if mom doesn't answer").
- A recipient has **many addresses** (home, work, villa). Each has structured Iranian address fields, a 10-digit postal code, a map pin and delivery notes (passed to the vendor).
- **One checkout can split into several deliveries.** Each has its own recipient, address, delivery day and gift message. This is the "send to mom AND to grandma" case.
- A **gift message** per delivery is printed on a card (FA, EN, or both). Choose: show the price on the receipt, or not ("gift receipt").
- **Recipient experience:** an SMS with the sender name, the delivery window and a tracking link (lightweight, Persian, works on slow connections). A "Thank you" reply goes back to the buyer, optionally with a photo or voice note (M3).

## 7. Catalog scope (launch)

About **300–500 SKUs** at launch, chosen for daily use:

- Fruit and vegetables (seasonal), herbs (sabzi: fresh, washed or chopped, a cultural must)
- Meat (lamb, beef, minced), chicken, fish (limited)
- Dairy (milk, yogurt, doogh, cheese, butter), eggs
- Bread (lavash, barbari, sangak: same-day, partner bakeries)
- Pantry: rice (Iranian and Indian basmati), oil, legumes, pasta, tomato paste, spices, saffron, tea, sugar
- Household basics: detergent, tissue, dish soap (phase 2)
- Sweets and nuts (ajil), dates (gifting)

## 8. Scope by phase

| Phase | Goal | Scope |
|---|---|---|
| **M0 Foundations** | Skeleton that deploys | Monorepo, CI, vibed-infra deploy, design system, auth, ledger skeleton |
| **M1 Closed beta (Tehran)** | 30–50 friendly buyers, real deliveries | Catalog, recipients and addresses, basket + packages (one-off), multi-delivery checkout, gift card, card rail (Stripe test mode until the legal gate), manual fulfillment queue with vendor receipts and POD, basic finance, MCP catalog tools |
| **M2 Public launch (Tehran + Karaj)** | Growth and retention | Subscriptions, customisation, substitutions UX, wallet/credits, alerts, full CFO dashboard, MCP for orders and ops, referral |
| **M3 Scale** | More cities, efficiency | Isfahan, Shiraz, Mashhad, Tabriz via partner fulfillers; vendor/courier APIs to automate placement; recipient thank-you loop; native apps (Expo); corporate gifting |
| **M4 Optimise** | Margin | Agent-placed vendor orders, vendor scoring and routing, dynamic pricing rules, AI-driven catalog upkeep |

## 9. Success metrics

| Metric | M1 target | M2 target |
|---|---|---|
| On-time delivery (on the promised day/window) | ≥ 90% | ≥ 95% |
| Order accuracy (no missing or wrong items) | ≥ 95% | ≥ 98% |
| POD attached (vendor photo or recipient confirmation) | 100% | 100% |
| Paid → placed with vendor | ≤ 4h (working hours) | ≤ 2h |
| Vendor cost overrun vs estimate | ≤ 5% | ≤ 3% |
| Buyer 8-week retention | — | ≥ 45% |
| Subscriptions as a share of revenue | — | ≥ 50% |
| Gross margin after FX | ≥ 20% | ≥ 28% |
| Contribution margin per order | ≥ 0 | ≥ $4 |
| CSAT (buyer) / NPS | ≥ 4.5 / ≥ 50 | same |

## 10. Out of scope (for now)

Marketplace for third-party sellers · our own warehouse, stock or riders (D-20) · cash on delivery in Iran · sending money (we sell goods, not remittances) · alcohol or restricted items · pharmacy (regulated: maybe a separate later track) · in-Iran buyers paying in IRR (possible later: Q-11).
