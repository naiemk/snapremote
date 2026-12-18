import { describe, expect, it } from "vitest"
import { acceptBody, outstandingGroups } from "./compliance"

const cur = [
  { kind: "terms", version: "2", summary: null, effectiveAt: "2026-01-01T00:00:00.000Z" },
  { kind: "privacy", version: "1", summary: null, effectiveAt: "2026-01-01T00:00:00.000Z" },
  { kind: "attestation", version: "1", summary: null, effectiveAt: "2026-01-01T00:00:00.000Z" },
] as const

describe("compliance helpers", () => {
  it("groups outstanding kinds and ignores kinds with no current version", () => {
    expect(outstandingGroups([...cur], ["privacy", "attestation", "refunds"])).toEqual(["terms", "attestation"])
    expect(outstandingGroups([...cur], [])).toEqual([])
  })
  it("accept body pins versions of outstanding kinds only", () => {
    expect(acceptBody([...cur], ["terms", "attestation"])).toEqual({ kinds: ["terms", "attestation"], versions: { terms: "2", attestation: "1" } })
  })
})
