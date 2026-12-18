const CANCELLABLE_DELIVERY = new Set(["scheduled", "to_place"])
const CLOSED_ORDER = new Set(["cancelled", "refunded", "expired", "completed"])

/** Mirrors the API's buyer-cancel rule: every live delivery must still be scheduled or waiting to be bought. */
export function canCancelOrder(o: { state: string; deliveries: { state: string }[] }): boolean {
  if (CLOSED_ORDER.has(o.state)) return false
  const live = o.deliveries.filter((d) => d.state !== "cancelled")
  return live.length > 0 && live.every((d) => CANCELLABLE_DELIVERY.has(d.state))
}

/** Public tracking URL for a token. */
export const trackingUrl = (origin: string, token: string) => `${origin}/t/${token}`

export type TrackStep = "preparing" | "on_the_way" | "delivered"
export const TRACK_STEPS: TrackStep[] = ["preparing", "on_the_way", "delivered"]
/** Index of the current step in the timeline (-1 when cancelled). Delayed counts as still preparing. */
export function trackStepIndex(status: string): number {
  if (status === "cancelled") return -1
  if (status === "delayed") return 0
  return Math.max(0, TRACK_STEPS.indexOf(status as TrackStep))
}
