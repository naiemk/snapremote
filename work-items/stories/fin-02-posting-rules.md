# FIN-02: Posting rules

Status: todo · Milestone: M1 · Epic: [FIN](../epics/e13-fin.md)

As finance, I see revenue, deferred revenue, COGS, fees and wallet movements posted automatically.

## Acceptance criteria

- Pure posting-rule functions per 07 §3 wired to events (card payment + fee, payout, dispute, float top-up, reconciled receipt → COGS, delivered → revenue); idempotent per source.

## Decisions

D-08 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Unit per rule; integration end-to-end order → entries.
