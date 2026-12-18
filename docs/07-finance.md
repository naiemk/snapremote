# 07 — Finance (CFO module)

## 1. Principles

1. **Double-entry ledger is the source of truth** for money. Dashboards read from the ledger and read models, never from ad-hoc sums over the orders.
2. **Multi-currency:** every journal line carries the **transaction currency + amount** and the **functional currency (USD) amount** at the rate used. IRR costs are converted at the order's snapshot rate. Treasury conversions realise FX gain/loss.
3. **Immutable:** entries are never edited, only reversed. Each period can be **closed** (locked) monthly.
4. **Every entry has a source** (`order`, `delivery`, `payment`, `refund`, `dispute`, `payout`, `fulfillment`, `float_topup`, `fx_conversion`, `manual`) for drill-down.

## 2. Chart of accounts (starter)

| Code | Account | Type |
|---|---|---|
| 1000 | Treasury — crypto wallets (per network/asset sub-accounts) | Asset |
| 1005 | Processor balance — Stripe (pending + available) | Asset |
| 1006 | Processor reserve / held funds | Asset |
| 1010 | Bank — foreign (per bank) | Asset |
| 1020 | Bank/cash — Iran operating (IRR), if any | Asset |
| 1100 | Payments in transit (confirmed, not swept / payout in transit) | Asset |
| 1300 | Fulfiller floats — IRR advances (per fulfiller sub-account) | Asset |
| 1310 | Vendor prepayments / credit balances (IRR) | Asset |
| 1400 | Dispute funds withdrawn (pending outcome) | Asset |
| 2000 | Customer wallet balances | Liability |
| 2010 | Deferred revenue — paid, not delivered | Liability |
| 2020 | Prepaid subscriptions | Liability |
| 2100 | Accounts payable — vendors (IRR, on credit terms) | Liability |
| 2200 | Fulfiller fees payable | Liability |
| 2300 | Taxes payable (per jurisdiction) | Liability |
| 3000 | Equity / owner contributions | Equity |
| 4000 | Product revenue | Revenue |
| 4010 | Delivery fee revenue | Revenue |
| 4020 | Service fee revenue | Revenue |
| 4100 | Discounts & promotions (contra) | Revenue |
| 4200 | Refunds & credits (contra) | Revenue |
| 5000 | COGS — vendor purchases (products) | Expense |
| 5010 | COGS — vendor delivery fees | Expense |
| 5020 | Failed placements / write-offs (vendor cost not recovered) | Expense |
| 5030 | Fulfiller fees | Expense |
| 6010 | Payment / network fees (Stripe fees, chain fees) | Expense |
| 6015 | Chargebacks lost + dispute fees | Expense |
| 6020 | SMS & notifications | Expense |
| 6200 | Payroll (ops, Iran) | Expense |
| 6300 | Cloud & software | Expense |
| 6400 | Marketing | Expense |
| 7000 | FX gain / loss (realised) | Other |
| 7010 | FX gain / loss (unrealised, period-end revaluation) | Other |

## 3. Posting rules (automated)

| Event | Debit | Credit |
|---|---|---|
| Card payment succeeded for an order ($100, of which $5 delivery) | 1005 Processor balance 100 | 2010 Deferred revenue 100 |
| ↳ Stripe fee on that charge | 6010 Fees | 1005 Processor balance |
| Crypto payment confirmed | 1000 Treasury | 2010 Deferred revenue |
| Wallet top-up (card or crypto) | 1005 or 1000 | 2000 Customer wallets |
| Order paid from wallet | 2000 Customer wallets | 2010 Deferred revenue |
| Processor payout to bank | 1100 In transit → 1010 Bank | 1005 Processor balance |
| Network fee on sweep | 6010 Fees | 1000 Treasury |
| Float top-up to a fulfiller (USD → IRR via exchanger) | 1300 Fulfiller float (IRR @ realised) | 1010 Bank or 1000 Treasury (USD) ± 7000 FX gain/loss |
| Fulfillment reconciled (vendor receipt, paid from float) | 5000 COGS products · 5010 vendor delivery fee (IRR → USD at the order's snapshot rate) | 1300 Fulfiller float (± 7000 for the snapshot-vs-float-rate difference) |
| ↳ vendor on credit terms instead | 5000 · 5010 | 2100 AP vendors |
| Fulfiller fee accrued | 5030 Fulfiller fees | 2200 Fees payable |
| Delivery delivered | 2010 Deferred revenue 100 | 4000 Product 95 · 4010 Delivery 5 |
| Weight/substitution difference credited to the wallet | 4200 Refunds & credits | 2000 Customer wallets |
| Refund to the card | 4200 (if after delivery) or 2010 (if before) | 1005 Processor balance |
| Dispute opened ($100 + $15 fee) | 1400 Dispute funds 100 · 6015 Dispute fee 15 | 1005 Processor balance 115 |
| ↳ dispute won | 1005 Processor balance | 1400 Dispute funds |
| ↳ dispute lost | 6015 Chargebacks lost (and reverse revenue if recognised) | 1400 Dispute funds |
| Vendor failed after payment, cost not recovered | 5020 Failed placements | 1300 Fulfiller float |
| Subscription prepaid 3 months | 1005 or 1000 | 2020 Prepaid subscriptions → moved to 2010 per cycle |

Posting rules are code (`ledger/posting-rules/*.ts`), each a pure function `event → JournalEntry`, unit-tested to balance.

## 4. CFO dashboard (`/finance`)

Top: a period picker (today, WTD, MTD, QTD, YTD, custom) + compare (previous period / last year) + currency (USD; EUR view).

**Row 1 — KPI tiles** (value, Δ vs. compare, sparkline):
Net revenue · Gross margin % · Contribution margin per order · Orders delivered · AOV · Active subscriptions · MRR (subscription) · Cash (all treasury, USD-equiv.) · **Held at processor** · Customer wallet liability · Open disputes (count, $) and dispute rate · FX realised gain/loss.

**Row 2 — charts:**
- Revenue vs. COGS vs. gross margin % (a weekly bar + line)
- **Unit economics waterfall per average order:** price → discounts → vendor cost → vendor delivery fee → fulfiller fee → payment fees → chargebacks → contribution
- Cash position by account (stacked area: processor balance, foreign bank, crypto, fulfiller floats), with the float days-of-cover

**Row 3 — tables:**
- Margin by category and by package plan (revenue, COGS, GM%, trend)
- Top 20 SKUs by gross profit, and the bottom 20 (negative or low margin)
- Fulfiller float statements and ageing (spend without a receipt) · Vendor AP ageing · Deferred revenue ageing (paid, not delivered: should be ≤ 7 days)
- **Cost variance:** estimated vs. actual vendor cost by area, vendor and category

**Row 4 — FX panel:** market vs. pricing rate over time; the exposure (fulfiller floats + vendor AP) in USD; realised FX per conversion; the "what if the rate moves ±10%" impact on margin.

**Cohorts (M2):** buyer retention by first-order month; revenue per cohort; subscription churn and reactivation; LTV/CAC (CAC from marketing spend entries).

## 5. Reports

| Report | Contents | Export |
|---|---|---|
| P&L | By month; by category; by city (M3) | CSV/XLSX/PDF |
| Balance sheet | At date | CSV/PDF |
| Cash flow | Direct method from the treasury accounts | CSV |
| Trial balance | Per period; must net to zero | CSV |
| Sales register | Every order: date, buyer country, currency, net, fees, tax fields | CSV (for the accountant / tax) |
| Wallet liability | Balances per buyer; reconciles to account 2000 | CSV |
| FX realised | Each conversion: amount, realised rate, snapshot-weighted rate, gain/loss | CSV |
| Fulfillment costs | Each fulfillment order: vendor, ref, estimated vs. actual IRR, USD at snapshot, receipt link | CSV |
| Float statement | Per fulfiller: top-ups, purchases with receipts, balance | CSV/PDF |
| Disputes | Each dispute: reason, amount, evidence, outcome, fees | CSV |
| Payment reconciliation | Rail transactions vs. ledger (Stripe balance transactions and payouts ↔ intent ↔ entry; on-chain tx hash ↔ intent ↔ entry) | CSV |

## 6. Metric definitions (one source, also exposed to MCP `reports.query_metric`)

- **Net revenue** = 4000 + 4010 + 4020 − 4100 − 4200 for delivered orders in the period (recognised on delivery).
- **Gross margin** = net revenue − (5000 + 5010 + 5020 + 5030). **GM%** = gross margin / net revenue.
- **Contribution per order** = (gross margin − 6010 − 6015 − 6020) / delivered orders.
- **Dispute rate** = disputes opened / card charges (keep < 0.5%; processors act near 0.75–1%).
- **AOV** = net revenue / delivered orders.
- **MRR** = ∑ active subscriptions normalised to monthly (weekly × 52/12).
- **Cash** = ∑ asset accounts 1000–1100 in USD at period-end rates (1006 held funds shown separately).
- **Float days of cover** = ∑ fulfiller floats (1300) / average daily vendor spend (last 14 days).

## 7. Controls

- A daily automatic reconciliation: Stripe balance and payouts (API) vs. ledger 1005/1100, and treasury wallet balances (on-chain) vs. ledger 1000 → an alert on mismatch.
- Every fulfillment cost needs a receipt photo; spend without a receipt after 48h is flagged on the float statement.
- Float top-ups need `finance` + a second approver above a threshold.
- Wallet sum per buyer = account 2000 → an alert on mismatch.
- Manual journal entries need `finance` (`ledger:write`). Entries above the threshold (setting `finance.manual_entry_threshold`, per currency in minor units, default 1000.00 USD; a currency without a threshold always needs approval) wait as `pending` for a second, different finance user (`ledger:approve`, human-only; also enforced by a DB check). Entries must balance and name existing accounts; every step is audited.
- Period close (`close_period`, `ledger:close`, human-only): locks journal entries dated (UTC) on or before the period end. A DB trigger rejects any insert dated on or before the latest closed period end, and `closed_periods` is immutable. A period can only be closed after its last day and in order. Corrections are never back-dated: they post with today's date, in the open period, and reference the original entry in the memo.
- Daily reconciliation (worker cron `fin-reconcile`, 03:15 UTC, or `run_reconciliation`): per currency it checks wallet balances vs ledger 2000, each wallet vs its transactions, processor balance (via a `ProcessorBalanceSource`; the default reports what the ledger holds) vs ledger 1005/1100, and that the trial balance nets to zero. The result is a `reconciliation_runs` row; every failed check raises a critical `reconciliation` alert that resolves when a later run passes.
