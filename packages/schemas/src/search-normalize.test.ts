import { describe, expect, it } from "vitest";
import { normalizeSearchText, searchTokens } from "./search-normalize.js";

describe("normalizeSearchText", () => {
  it("folds Arabic ye and kaf to Persian", () => {
    expect(normalizeSearchText("علي")).toBe(normalizeSearchText("علی"));
    expect(normalizeSearchText("كتاب")).toBe("کتاب");
    expect(normalizeSearchText("ى")).toBe("ی");
  });
  it("removes ZWNJ so spaced-by-ZWNJ and joined forms match", () => {
    expect(normalizeSearchText("می‌خواهم")).toBe(normalizeSearchText("میخواهم"));
  });
  it("strips diacritics and tatweel", () => {
    expect(normalizeSearchText("سِیبـ")).toBe("سیب");
    expect(normalizeSearchText("مُحَمَّد")).toBe("محمد");
  });
  it("maps Persian and Arabic-Indic digits to Latin", () => {
    expect(normalizeSearchText("۱۲۳ ٤٥٦ kg")).toBe("123 456 kg");
  });
  it("lowercases and strips Latin accents", () => {
    expect(normalizeSearchText("  ÄPPLE  Åsa Çay  Işık ")).toBe("apple asa cay isik");
  });
  it("turns punctuation into single spaces", () => {
    expect(normalizeSearchText("sib،  sabz; (apple)!")).toBe("sib sabz apple");
    expect(searchTokens("سیب-قرمز")).toEqual(["سیب", "قرمز"]);
  });
  it("is idempotent", () => {
    const s = normalizeSearchText("كُتابِ ۱۲ Åre");
    expect(normalizeSearchText(s)).toBe(s);
  });
});
