# FIN-01: Ledger core

Status: todo · Milestone: M0 · Epic: [FIN](../epics/e13-fin.md)

As finance, I trust that every entry balances and nothing is edited.

## Acceptance criteria

- Accounts (chart from 07 §2), JournalEntry/JournalLine with txn and functional currency, source refs.
- Reject unbalanced entries; reversals only; period lock.

## Decisions

D-08, D-14 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Property tests: Σdebits = Σcredits.
