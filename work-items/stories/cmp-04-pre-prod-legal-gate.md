# CMP-04: Pre-prod legal gate

Status: todo · Milestone: M1 · Epic: [CMP](../epics/e15-cmp.md)

As the founder, I switch `srmain` to live payments only after counsel, the processor and the trademark check have all said yes.

## Acceptance criteria

- Gate checklist from 08: counsel opinion (Q-03, Q-04), live processor account on a truthful application, trademark check (D-21), fulfiller partner terms.
- A `payments.live_mode` setting that only an owner can flip, recorded in the audit log; `srmain` refuses live keys while the gate is open.

## Decisions

D-18, D-19, D-21 — see [decisions](../../docs/decisions.md).

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: live keys rejected while the gate is closed.
