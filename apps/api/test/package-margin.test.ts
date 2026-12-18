import { describe, expect, it } from "vitest";
import { projectMargin } from "../src/packages/margin.js";

describe("projectMargin", () => {
  it("converts IRR cost at the configured rate and compares to the floor", () => {
    // 600,000,000 IRR at 60,000,000 IRR per USD = $10.00 cost; price $15.00 -> 33.33% margin
    const r = projectMargin({ priceMinor: 1500n, currency: "USD", costIrr: 600_000_000n, fxIrrPerMajor: 60_000_000n, floorBps: 2200 });
    expect(r).toEqual({ costMinor: 1000n, marginMinor: 500n, marginBps: 3333, belowFloor: false });
  });
  it("flags a margin under the floor", () => {
    const r = projectMargin({ priceMinor: 1200n, currency: "USD", costIrr: 600_000_000n, fxIrrPerMajor: 60_000_000n, floorBps: 2200 });
    expect(r.marginBps).toBe(1667);
    expect(r.belowFloor).toBe(true);
  });
  it("returns nulls when cost or rate is missing", () => {
    expect(projectMargin({ priceMinor: 1200n, currency: "USD", costIrr: null, fxIrrPerMajor: 1n, floorBps: 2200 }).marginBps).toBeNull();
    expect(projectMargin({ priceMinor: 1200n, currency: "USD", costIrr: 5n, fxIrrPerMajor: null, floorBps: 2200 }).belowFloor).toBeNull();
  });
});
