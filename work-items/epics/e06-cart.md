# Epic: E06 CART — Cart, checkout, multi-delivery and gifting

Status: todo · Starts: M1

## Outcome

One cart can hold several deliveries — each with its own recipient, address, delivery day and gift message — and is paid in one payment. Checkout quotes prices, fees and delivery days and locks a price snapshot.

## Risks

- Multi-delivery UX can confuse; keep a single-recipient fast path.
- Daily-cap races at checkout.

## Stories

- [CART-01](../stories/cart-01-cart-with-deliveries.md): Cart with deliveries (M1)
- [CART-02](../stories/cart-02-delivery-days-and-windows.md): Delivery days and windows (M1)
- [CART-03](../stories/cart-03-gift-messages-and-cards.md): Gift messages and cards (M1)
- [CART-04](../stories/cart-04-checkout-quote-and-order-creation.md): Checkout quote and order creation (M1)
- [CART-05](../stories/cart-05-promotions-and-vouchers.md): Promotions and vouchers (M2)

## Tasks

Broken down into tasks before the epic's milestone starts.

## Spec pointers

- docs/03-ux.md F1, F4 and §5 cart/checkout
- docs/05-architecture.md §4.3
