import { describe, expect, it } from "vitest";
import { mergeUsdLimit } from "./compliance.js";

describe("mergeUsdLimit", () => {
  it("keeps non-USD limits when USD is edited", () => {
    expect(mergeUsdLimit({ USD: 1, EUR: 5000 }, "2000", "perOrder")).toEqual({ EUR: 5000, USD: 2000 });
  });
  it("a blank field clears USD alone", () => {
    expect(mergeUsdLimit({ USD: 1, SEK: 9000 }, "  ", "perBuyer")).toEqual({ SEK: 9000 });
    expect(mergeUsdLimit(undefined, "")).toEqual({});
  });
  it("rejects fractions, negatives and non-numbers", () => {
    for (const bad of ["1.5", "-1", "abc"]) expect(() => mergeUsdLimit({}, bad, "perOrder")).toThrow(/perOrder: whole number of cents/);
  });
  it("accepts zero", () => {
    expect(mergeUsdLimit({}, "0")).toEqual({ USD: 0 });
  });
});
