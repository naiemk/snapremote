import { describe, expect, it } from "vitest";
import { mergeUsdLimit, parseSanctionsEntries } from "./compliance.js";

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
