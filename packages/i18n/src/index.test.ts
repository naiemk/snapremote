import { describe, expect, it } from "vitest"
import { createT, detectLocale, dir, localizeDigits, normalizeDigits } from "./index"

describe("i18n", () => {
  it("detects locale by query > cookie > accept-language", () => {
    expect(detectLocale({ query: "sv", cookie: "fa" })).toBe("sv")
    expect(detectLocale({ query: "xx", cookie: "fa" })).toBe("fa")
    expect(detectLocale({ acceptLanguage: "de;q=0.9, tr-TR;q=0.8, en;q=0.5" })).toBe("tr")
    expect(detectLocale({ acceptLanguage: "en;q=0.2, sv;q=0.9" })).toBe("sv")
    expect(detectLocale({})).toBe("en")
  })
  it("dir is rtl only for fa", () => {
    expect(dir("fa")).toBe("rtl")
    expect(dir("sv")).toBe("ltr")
  })
  it("digits", () => {
    expect(localizeDigits("a 12", "fa")).toBe("a ۱۲")
    expect(localizeDigits("12", "en")).toBe("12")
    expect(normalizeDigits("۱۲٣")).toBe("123")
  })
  it("t interpolates", () => {
    expect(createT("en")("nav.home")).toBe("Home")
    expect(createT("sv")("nav.home")).toBe("Hem")
  })
})
