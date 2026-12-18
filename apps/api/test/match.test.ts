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

  it("scores both directions: a longer list entry matches a shorter subject and vice versa", () => {
    expect(bestMatch("Mohammad Testzadeh", [entry("Mohammad Hossein Testzadeh")])?.score ?? 0).toBeGreaterThanOrEqual(85);
    expect(bestMatch("Mohammad Hossein Testzadeh", [entry("Mohammad Testzadeh")])?.score ?? 0).toBeGreaterThanOrEqual(85);
    // A lone first name never matches a longer entry in the reverse direction.
    expect(bestMatch("Mohammad", [entry("Mohammad Hossein Testzadeh")])).toBeNull();
  });

  it("drops the honorifics sid, aqa and aga", () => {
    expect(nameTokens("Sid Kaveh")).toEqual(["kaveh"]);
    expect(nameTokens("Aqa Kaveh")).toEqual(["kaveh"]);
    expect(nameTokens("Aga Kaveh")).toEqual(["kaveh"]);
    expect(bestMatch("Aga Kaveh Testzadeh", seeded)?.score ?? 0).toBeGreaterThanOrEqual(85);
  });

  it("a two-token subject does not match a four-token entry that merely contains both tokens", () => {
    expect(bestMatch("Ali Mohammadi", [entry("Ali Reza Mohammadi Testzadeh")])).toBeNull();
    expect(bestMatch("Mohammad Testzadeh", [entry("Mohammad Hossein Testzadeh")])?.score ?? 0).toBeGreaterThanOrEqual(85);
  });

  it("tokenizes the entry from its name at match time, not from a stale stored normalized form", () => {
    const stale = { id: "x", name: "Aga Khan", normalized: "aga khan", listName: "L" };
    expect(bestMatch("Aga Khan", [stale])?.score ?? 0).toBeGreaterThanOrEqual(85);
  });
});
