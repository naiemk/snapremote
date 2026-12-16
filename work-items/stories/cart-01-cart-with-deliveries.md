# CART-01: Cart with deliveries

Status: todo · Milestone: M1 · Epic: [CART](../epics/e06-cart.md)

As a buyer, I add items and choose which family member each group goes to.

## Acceptance criteria

- Cart → CartDelivery (recipient, address) → CartLine; default single delivery.
- Move/copy lines between deliveries; per-delivery subtotal and minimum.
- Persisted server-side for signed-in buyers; merges guest cart on sign-in.

## Decisions

None yet.

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration for cart operations; e2e split cart.
