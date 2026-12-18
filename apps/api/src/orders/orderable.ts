/** Delivery-date rule shared by the service check (what the shop offers) and order validation (what the API accepts). */
export interface DeliveryDayRule { weekday: number; cutoffTime: string; leadDays: number; active: boolean }

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Local calendar date and "HH:MM" in a timezone. */
export function localNow(timezone: string, now = new Date()): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}` };
}

/** Earliest orderable date (YYYY-MM-DD) for a delivery-day rule: area-local today + leadDays, +1 once the cutoff has passed. */
export function earliestDate(rule: Pick<DeliveryDayRule, "cutoffTime" | "leadDays">, timezone: string, now = new Date()): string {
  const local = localNow(timezone, now);
  const [y, m, d] = local.date.split("-").map(Number);
  return ymd(new Date(Date.UTC(y!, m! - 1, d!) + (rule.leadDays + (local.time >= rule.cutoffTime.slice(0, 5) ? 1 : 0)) * 86400000));
}

/** Orderable delivery dates for the next `horizonDays` area-local days: active weekdays on or after that weekday's earliest date. */
export function orderableDates(days: DeliveryDayRule[], timezone: string, now = new Date(), horizonDays = 28): string[] {
  const local = localNow(timezone, now).date.split("-").map(Number);
  const start = Date.UTC(local[0]!, local[1]! - 1, local[2]!);
  const out: string[] = [];
  for (let i = 0; i < horizonDays; i++) {
    const d = new Date(start + i * 86400000);
    const rule = days.find((x) => x.active && x.weekday === d.getUTCDay());
    if (rule && ymd(d) >= earliestDate(rule, timezone, now)) out.push(ymd(d));
  }
  return out;
}
