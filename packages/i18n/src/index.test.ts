import { describe, expect, it } from "vitest"
import { createT, formatDate, formatDateTime, detectLocale, dir, localizeDigits, normalizeDigits } from "./index"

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

describe("jalali dates", () => {
  it("fa renders the Persian calendar with Persian digits", () => {
    expect(formatDate("2026-03-21", "fa", { year: "numeric", month: "long", day: "numeric" })).toBe("۱ فروردین ۱۴۰۵")
    expect(formatDate("2026-03-20", "fa", { year: "numeric", month: "numeric", day: "numeric" })).toBe("۱۴۰۴/۱۲/۲۹")
  })
  it("other locales stay Gregorian", () => {
    expect(formatDate("2026-03-21", "en", { year: "numeric", month: "long", day: "numeric" })).toBe("March 21, 2026")
    expect(formatDateTime("2026-03-21T09:05:00Z", "sv")).toBe("2026-03-21 09:05")
  })
  it("fa date-time is Jalali with Persian digits", () => {
    expect(formatDateTime("2026-03-21T09:05:00Z", "fa")).toMatch(/^۱۴۰۵\/۰۱\/۰۱.*۰۹:۰۵$/)
  })
})
