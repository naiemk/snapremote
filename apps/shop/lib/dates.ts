export type DeliveryDay = { weekday: number; cutoffTime: string; leadDays: number; active: boolean }

const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`

/**
 * Orderable delivery dates (YYYY-MM-DD) for an area's delivery days: active weekdays at least `leadDays` out
 * (one more day when today's cutoff has passed). Dates are calendar days in UTC; the API re-validates.
 */
export function candidateDates(days: DeliveryDay[], now: Date, horizonDays = 28): string[] {
  const out: string[] = []
  const hhmm = `${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}`
  for (let i = 0; i <= horizonDays; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + i))
    const rule = days.find((x) => x.active && x.weekday === d.getUTCDay())
    if (!rule) continue
    const pastCutoff = rule.leadDays === 0 && i === 0 && hhmm >= rule.cutoffTime.slice(0, 5)
    if (i < rule.leadDays || pastCutoff) continue
    out.push(iso(d))
  }
  return out
}
