# RCP-01: Recipient address book

Status: todo · Milestone: M1 · Epic: [RCP](../epics/e03-rcp.md)

As a buyer, I add my mother, brother and aunt as recipients with their phone numbers and a relationship label.

## Acceptance criteria

- CRUD recipients: name (EN/FA), relationship, Iranian mobile (validated), language preference, delivery notes passed to the vendor.
- Phone and address lines encrypted at rest; lookup by hash.
- Recipients are reusable across orders and subscriptions.

## Decisions

D-15 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration for encryption round trip; e2e add/edit.
