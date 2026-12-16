# Epic: E13 FIN — Ledger and CFO

Status: todo · Starts: M1

## Outcome

A double-entry, multi-currency ledger with automated posting rules is the source of truth; the CFO dashboard and reports in 07 read from it; reconciliations run daily; periods close monthly.

## Risks

- Posting-rule bugs silently corrupt numbers: property tests and invariants.
- IRR vendor costs converted at the wrong rate (snapshot vs. float rate).

## Stories

- [FIN-01](../stories/fin-01-ledger-core.md): Ledger core (M0)
- [FIN-02](../stories/fin-02-posting-rules.md): Posting rules (M1)
- [FIN-03](../stories/fin-03-reconciliation-and-controls.md): Reconciliation and controls (M1)
- [FIN-04](../stories/fin-04-cfo-dashboard.md): CFO dashboard (M2)
- [FIN-05](../stories/fin-05-reports-and-exports.md): Reports and exports (M1)

## Tasks

Broken down into tasks before the epic's milestone starts.

## Spec pointers

- docs/07-finance.md
