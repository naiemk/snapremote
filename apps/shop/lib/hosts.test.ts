import { afterEach, describe, expect, it } from "vitest"
import { langCookieDomain } from "./hosts"

afterEach(() => delete process.env.LANDING_HOST)

describe("langCookieDomain", () => {
  it("shares the cookie across the landing host and its subdomains", () => {
    expect(langCookieDomain("khonevadeh.com")).toBe(".khonevadeh.com")
    expect(langCookieDomain("www.khonevadeh.com")).toBe(".khonevadeh.com")
    expect(langCookieDomain("app.khonevadeh.com")).toBe(".khonevadeh.com")
  })
  it("stays host-only for other hosts, ip and localhost", () => {
    expect(langCookieDomain("shop.snapremote.57-131-150-182.sslip.io")).toBeUndefined()
    expect(langCookieDomain("localhost:3000")).toBeUndefined()
    process.env.LANDING_HOST = "localhost:3000"
    expect(langCookieDomain("localhost:3000")).toBeUndefined()
    process.env.LANDING_HOST = "10.0.0.1"
    expect(langCookieDomain("10.0.0.1")).toBeUndefined()
  })
})
