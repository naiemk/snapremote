import { describe, expect, it } from "vitest";
import { bestMatch, nameSkeleton, nameTokens, normalizeName } from "../src/compliance/match.js";

const entry = (name: string) => ({ id: "1", name, normalized: normalizeName(name), listName: "L" });
const seeded = [entry("Kaveh Testzadeh")];

describe("sanctions name matching", () => {
  it.each([
    ["Kaveh Testzadeh"],
    ["Testzadeh, Kaveh"],
    ["کاوه تستزاده"],
    ["Kaveh Testzadeh Ahmadi"],
    ["Mr Kaveh Testzadeh"],
    ["Dr. Kaveh Testzadeh"],
    ["K. Testzadeh"],
    ["Kaveh Tesztzadeh"],
    ["KAVEH  TÉSTZADEH"],
  ])("matches %s", (name) => {
    expect(bestMatch(name, seeded)?.score ?? 0).toBeGreaterThanOrEqual(85);
  });

  it.each([
    ["Kaveh Ahmadi"],
    ["Testzadeh"],
    ["Kaveh"],
    ["K. T."],
    ["Kevin Tester"],
    ["Sara Johnson"],
    ["Mr Smith"],
    ["کاوه احمدی"],
  ])("does not match %s", (name) => {
    expect(bestMatch(name, seeded)).toBeNull();
  });

  it("strips honorifics and keeps a name made only of them", () => {
    expect(nameTokens("Mr. Dr Kaveh")).toEqual(["kaveh"]);
    expect(nameTokens("Mr")).toEqual(["mr"]);
  });

  it("gives Persian and Latin spellings the same skeleton", () => {
    expect(nameSkeleton("کاوه تستزاده")).toBe(nameSkeleton("Kaveh Testzadeh"));
  });

  it("an initial alone never matches", () => {
    expect(bestMatch("K. T.", [entry("Kaveh Testzadeh")])).toBeNull();
  });
});
