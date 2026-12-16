# Epic: E07 PAY — Payments (Stripe primary, crypto fallback), FX and wallet

Status: todo · Starts: M1

## Outcome

Orders and top-ups are paid through a rail-agnostic PaymentIntent. A Stripe-like card processor is the primary rail (Payment Element, saved cards, off-session renewals) and runs in test mode until the pre-prod legal gate; a stablecoin rail is the fallback. FX rates drive versioned USD price lists; the wallet holds credits and weight differences.

## Risks

- Processors restrict Iran: the account can be closed and funds held. Truthful application, daily payouts, an exposure alert and a kill switch (D-19).
- Disputes and chargebacks on gifts to a third country.
- Webhook replay and double charges.
- FX moves faster than repricing.

## Stories

- [PAY-01](../stories/pay-01-paymentintent-and-the-stripe-adapter.md): PaymentIntent and the Stripe adapter (M1)
- [PAY-02](../stories/pay-02-fx-rates-and-price-lists.md): FX rates and price lists (M1)
- [PAY-03](../stories/pay-03-saved-cards-and-off-session-charges.md): Saved cards and off-session charges (M2)
- [PAY-04](../stories/pay-04-refunds.md): Refunds (M1)
- [PAY-05](../stories/pay-05-disputes-and-evidence.md): Disputes and evidence (M1)
- [PAY-06](../stories/pay-06-payouts-exposure-and-kill-switch.md): Payouts, exposure and kill switch (M1)
- [PAY-07](../stories/pay-07-wallet-and-credits.md): Wallet and credits (M2)
- [PAY-08](../stories/pay-08-crypto-fallback-rail.md): Crypto fallback rail (M2)

## Tasks

Broken down into tasks before the epic's milestone starts.

## Spec pointers

- docs/02-compliance-payments-fx.md §2, §2.0
- docs/05-architecture.md §4.3
- docs/07-finance.md §3
