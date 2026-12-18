import { describe, expect, it } from "vitest"
import { formatMinor, freeDeliveryHint, thresholdPercent } from "./money"

describe("formatMinor", () => {
  it("formats integer cents per locale", () => {
    expect(formatMinor(1250, "USD", "en")).toBe("$12.50")
    expect(formatMinor(0, "USD", "en")).toBe("$0.00")
    expect(formatMinor(1250, "USD", "sv")).toContain("12,50")
    expect(formatMinor(1250, "USD", "fa")).toMatch(/[۰-۹]/)
  })
})

describe("free delivery copy", () => {
  it("free when threshold met", () => {
    expect(freeDeliveryHint(0, true)).toEqual({ kind: "free" })
    expect(freeDeliveryHint(0, false)).toEqual({ kind: "free" })
  })
  it("away when below", () => expect(freeDeliveryHint(1500, false)).toEqual({ kind: "away", amountMinor: 1500 }))
  it("none when country has no threshold", () => expect(freeDeliveryHint(null, false)).toEqual({ kind: "none" }))
  it("progress percent", () => {
    expect(thresholdPercent(2500, 2500)).toBe(50)
    expect(thresholdPercent(0, 5000)).toBe(0)
    expect(thresholdPercent(5000, 0)).toBe(100)
    expect(thresholdPercent(100, null)).toBe(0)
  })
})

import { canCancelOrder, trackStepIndex, trackingUrl } from "./orders"
describe("orders helpers", () => {
  it("cancel only while deliveries are not yet bought", () => {
    expect(canCancelOrder({ state: "paid", deliveries: [{ state: "to_place" }] })).toBe(true)
    expect(canCancelOrder({ state: "in_progress", deliveries: [{ state: "placed_with_vendor" }] })).toBe(false)
    expect(canCancelOrder({ state: "cancelled", deliveries: [{ state: "cancelled" }] })).toBe(false)
    expect(canCancelOrder({ state: "paid", deliveries: [{ state: "to_place" }, { state: "cancelled" }] })).toBe(true)
  })
  it("tracking", () => {
    expect(trackingUrl("https://x.y", "abc")).toBe("https://x.y/t/abc")
    expect(trackStepIndex("on_the_way")).toBe(1)
    expect(trackStepIndex("delivered")).toBe(2)
    expect(trackStepIndex("delayed")).toBe(0)
    expect(trackStepIndex("cancelled")).toBe(-1)
  })
})
