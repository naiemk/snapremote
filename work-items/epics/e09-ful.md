# Epic: E09 FUL — Manual drop-ship fulfillment

Status: todo · Starts: M1

## Outcome

We only sell. Each paid delivery becomes a fulfillment order that a fulfiller (staff or partner) claims, places by hand with a third-party vendor in Iran, reconciles against the vendor receipt, and closes with proof of delivery. No warehouse, stock, picking or riders (D-20). Fulfillers work from a phone, offline-tolerant.

## Risks

- Vendor reliability and price drift: rolling cost estimates and an overrun alert.
- Fulfiller floats are cash in someone's hands: receipts, statements and limits.
- Internet disruption in Iran (offline PWA).
- Placement backlog at peaks: SLA timer and the unplaced alert.

## Stories

- [FUL-01](../stories/ful-01-service-areas-and-delivery-days.md): Service areas and delivery days (M1)
- [FUL-02](../stories/ful-02-fulfillment-queue-and-claim.md): Fulfillment queue and claim (M1)
- [FUL-03](../stories/ful-03-placement-and-vendor-directory.md): Placement and vendor directory (M1)
- [FUL-04](../stories/ful-04-receipt-reconciliation-substitutions-and.md): Receipt reconciliation, substitutions and credits (M1)
- [FUL-05](../stories/ful-05-tracking-pod-and-re-placement.md): Tracking, POD and re-placement (M1)
- [FUL-06](../stories/ful-06-fulfillers-and-floats.md): Fulfillers and floats (M1)
- [FUL-07](../stories/ful-07-offline-fulfiller-pwa.md): Offline fulfiller PWA (M1)
- [FUL-08](../stories/ful-08-vendor-and-courier-apis.md): Vendor and courier APIs (M3)

## Tasks

Broken down into tasks before the epic's milestone starts.

## Spec pointers

- docs/06-backoffice-and-mcp.md §2.3–2.4, §2.7
- docs/05-architecture.md §4 (FulfillmentOrder machine), §8
- docs/03-ux.md F9
