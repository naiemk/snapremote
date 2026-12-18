import { describe, expect, it } from "vitest";
import { earliestDate, orderableDates } from "../src/orders/orderable.js";

const rule = (weekday: number, leadDays: number, active = true) => ({ weekday, cutoffTime: "12:00", leadDays, active });
const all = (leadDays: number) => [0, 1, 2, 3, 4, 5, 6].map((w) => rule(w, leadDays));

describe("orderableDates", () => {
  it("leadDays 1 after cutoff skips tomorrow", () => {
    const now = new Date("2026-12-18T13:00:00Z");
    expect(earliestDate(rule(0, 1), "UTC", now)).toBe("2026-12-20");
    expect(orderableDates(all(1), "UTC", now)[0]).toBe("2026-12-20");
    expect(orderableDates(all(1), "UTC", new Date("2026-12-18T08:00:00Z"))[0]).toBe("2026-12-19");
  });
  it("leadDays 0 before and after cutoff", () => {
    expect(orderableDates(all(0), "UTC", new Date("2026-12-18T08:00:00Z"))[0]).toBe("2026-12-18");
    expect(orderableDates(all(0), "UTC", new Date("2026-12-18T12:00:00Z"))[0]).toBe("2026-12-19");
  });
  it("uses the area-local date when it differs from UTC", () => {
    // 22:00 UTC Dec 18 is 01:30 Dec 19 in Tehran: local today is Dec 19, before cutoff
    expect(orderableDates(all(0), "Asia/Tehran", new Date("2026-12-18T22:00:00Z"))[0]).toBe("2026-12-19");
    // 03:00 UTC Dec 19 is 19:00 Dec 18 in Los Angeles: past cutoff, so Dec 19
    expect(orderableDates(all(0), "America/Los_Angeles", new Date("2026-12-19T03:00:00Z"))[0]).toBe("2026-12-19");
    // 03:00 UTC Dec 19 is 19:00 Dec 18 LA; UTC would say Dec 19 before cutoff
    expect(orderableDates(all(0), "UTC", new Date("2026-12-19T03:00:00Z"))[0]).toBe("2026-12-19");
  });
  it("skips inactive weekdays and stays within 28 days", () => {
    const r = orderableDates([rule(5, 0), rule(2, 0, false)], "UTC", new Date("2026-12-18T08:00:00Z"));
    expect(r).toEqual(["2026-12-18", "2026-12-25", "2027-01-01", "2027-01-08"]);
  });
});
