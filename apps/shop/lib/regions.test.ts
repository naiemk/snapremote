import { describe, expect, it, vi } from "vitest"

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }))
const { countryToRegion, countryFromIp, regionForLocale, isRegion, REGIONS } = await import("./regions")

describe("countryToRegion", () => {
  it("maps North America", () => {
    for (const c of ["US", "CA", "MX"]) expect(countryToRegion(c, "en")).toBe("NA")
  })
  it("maps Europe except Sweden", () => {
    for (const c of ["DE", "FR", "GB", "CH", "NO", "IS"]) expect(countryToRegion(c, "en")).toBe("EU")
    expect(countryToRegion("SE", "en")).toBe("SE")
  })
  it("maps AE and TR", () => {
    expect(countryToRegion("ae", "sv")).toBe("AE")
    expect(countryToRegion("TR", "en")).toBe("TR")
  })
  it("falls back by locale", () => {
    expect(countryToRegion("AU", "sv")).toBe("SE")
    expect(countryToRegion(null, "tr")).toBe("TR")
    expect(countryToRegion("IR", "en")).toBe("NA")
    expect(regionForLocale("fa")).toBe("NA")
  })
  it("never offers Iran", () => {
    expect(REGIONS).not.toContain("IR")
    expect(isRegion("IR")).toBe(false)
  })
})

describe("countryFromIp", () => {
  it("resolves public IPs with the bundled database", () => {
    expect(countryFromIp("8.8.8.8")).toBe("US")
    expect(countryFromIp("2a00:1450:4001::1")).toBe("DE")
  })
  it("is fail-safe", () => {
    expect(countryFromIp(null)).toBeNull()
    expect(countryFromIp("not-an-ip")).toBeNull()
  })
})
