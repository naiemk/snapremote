import { describe, expect, it } from "vitest"
import { clientIp, isDotSegment } from "./client-ip"

const h = (o: Record<string, string>) => new Headers(o)

describe("clientIp", () => {
  it("gives distinct values for distinct clients", () => {
    expect(clientIp(h({ "x-real-ip": "2.2.2.2" }))).toBe("2.2.2.2")
    expect(clientIp(h({ "x-real-ip": "3.3.3.3" }))).toBe("3.3.3.3")
  })
  it("uses the rightmost x-forwarded-for entry, ignoring a spoofed chain", () => {
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 9.9.9.9" }))).toBe("9.9.9.9")
  })
  it("prefers x-real-ip and returns null with neither", () => {
    expect(clientIp(h({ "x-real-ip": "2.2.2.2", "x-forwarded-for": "1.1.1.1" }))).toBe("2.2.2.2")
    expect(clientIp(h({}))).toBeNull()
  })
})

describe("isDotSegment", () => {
  it("rejects dot segments in all encodings", () => {
    for (const s of [".", "..", "%2e", "%2E%2e", ".%2e", "a%2Fb"]) expect(isDotSegment(s)).toBe(true)
    expect(isDotSegment("confirm")).toBe(false)
  })
})
