# RCP-02: Addresses with map pin and service-area check

Status: todo · Milestone: M1 · Epic: [RCP](../epics/e03-rcp.md)

As a buyer, I enter my mother's address in Persian, drop a pin, and immediately know whether we deliver there.

## Acceptance criteria

- Structured Iranian address: province, city, district, street, alley, plaque, unit, floor, postcode (10 digits), landmark.
- MapLibre + Neshan pin and reverse geocode; service-area point-in-polygon check; clear 'not served yet' state with a waitlist.
- Several addresses per recipient (home, work) with a default.

## Decisions

None yet.

## Tasks

To be broken down before the milestone starts.

## Tests

- Unit: service-area check; e2e: served and not-served addresses.
