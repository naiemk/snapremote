import { describe, expect, it } from "vitest";
import { majorToMinor, mergeCurrencyLimitMajor, mergeUsdLimit, minorToMajor, parseSanctionsEntries } from "./compliance.js";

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

describe("parseSanctionsEntries", () => {
  it("parses CSV with a header, quoted cells, aliases and country", () => {
    const out = parseSanctionsEntries('name,aliases,country,sourceRef\n"Doe, John",J Doe;Johnny D,ir,ref-1\nAcme Trading,,,\n');
    expect(out).toEqual([
      { name: "Doe, John", aliases: ["J Doe", "Johnny D"], country: "IR", sourceRef: "ref-1" },
      { name: "Acme Trading" },
    ]);
  });
  it("parses a JSON array and { entries }", () => {
    expect(parseSanctionsEntries('[{"name":"Acme Trading"}]')).toEqual([{ name: "Acme Trading" }]);
    expect(parseSanctionsEntries('{"entries":[{"name":"Acme Trading","country":"se"}]}')).toEqual([{ name: "Acme Trading", country: "SE" }]);
  });
  it("rejects empty, bad JSON and invalid entries with a readable message", () => {
    expect(() => parseSanctionsEntries("  ")).toThrow(/No entries/);
    expect(() => parseSanctionsEntries("[oops")).toThrow(/Invalid JSON/);
    expect(() => parseSanctionsEntries("Acme Trading\nX")).toThrow(/Entry 2/);
  });
});

describe("major-unit limits", () => {
  it("parses decimals to minor units without floats", () => {
    expect(majorToMinor("500")).toBe(50000);
    expect(majorToMinor("500.5")).toBe(50050);
    expect(majorToMinor("1,250.05")).toBe(125005);
    expect(majorToMinor("0.07")).toBe(7);
    expect(majorToMinor("1.005")).toBeNull();
    expect(majorToMinor("-5")).toBeNull();
    expect(majorToMinor("abc")).toBeNull();
    expect(majorToMinor("1,5")).toBeNull();
    expect(majorToMinor("500,50")).toBeNull();
    expect(majorToMinor("1,000.50")).toBe(100050);
  });
  it("formats minor units for the form", () => {
    expect(minorToMajor(50000)).toBe("500.00");
    expect(minorToMajor(7)).toBe("0.07");
    expect(minorToMajor(undefined)).toBe("");
  });
  it("merges in major units, blank clears, bad throws", () => {
    expect(mergeCurrencyLimitMajor({ EUR: 1 }, "USD", "500")).toEqual({ EUR: 1, USD: 50000 });
    expect(mergeCurrencyLimitMajor({ USD: 5, EUR: 1 }, "USD", "")).toEqual({ EUR: 1 });
    expect(() => mergeCurrencyLimitMajor({}, "USD", "5x", "perOrder")).toThrow(/perOrder/);
  });
});
