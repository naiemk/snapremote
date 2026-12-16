# CART-04: Checkout quote and order creation

Status: todo · Milestone: M1 · Epic: [CART](../epics/e06-cart.md)

As a buyer, I see the full price in dollars, confirm, and an order is created with a price snapshot.

## Acceptance criteria

- `/checkout/quote` returns lines, fees, discounts, total, price-list version, FX rate id, expiry.
- Create order idempotently; `price_changed` if the quote expired.
- Order + deliveries + lines snapshotted.

## Decisions

D-09 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: quote → order idempotency; snapshot immutability.
