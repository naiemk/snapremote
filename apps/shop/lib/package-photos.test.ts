import { existsSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { packagePhoto } from "./package-photos"

describe("weekly family basket artwork", () => {
  it("uses a separate packaged photo for each basket", () => {
    const paths = ["basic", "standard", "premium"].map((tier) => packagePhoto(`weekly-family-${tier}`))
    expect(new Set(paths).size).toBe(3)
    for (const path of paths) {
      expect(path).toBeDefined()
      expect(existsSync(new URL(`../public${path}`, import.meta.url))).toBe(true)
    }
  })
  it("keeps the existing fallback for other baskets", () => {
    expect(packagePhoto("other-plan")).toBeUndefined()
  })
})
