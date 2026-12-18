import type { PolicyKind, PolicyVersionDto } from "@snapremote/schemas"

/** What the buyer ticks: terms and privacy share one box; refunds and the order declaration have their own. */
export type AcceptGroup = "terms" | "refunds" | "attestation"
export const GROUP_KINDS: Record<AcceptGroup, PolicyKind[]> = { terms: ["terms", "privacy"], refunds: ["refunds"], attestation: ["attestation"] }
export const GROUP_LINKS: Record<AcceptGroup, { kind: PolicyKind; href: string }[]> = {
  terms: [{ kind: "terms", href: "/policies/terms" }, { kind: "privacy", href: "/policies/privacy" }],
  refunds: [{ kind: "refunds", href: "/policies/refunds" }],
  attestation: [],
}

/** Groups with at least one current policy version the buyer has not accepted yet. */
export function outstandingGroups(current: Pick<PolicyVersionDto, "kind">[], outstanding: PolicyKind[]): AcceptGroup[] {
  const live = new Set(current.map((p) => p.kind))
  const need = new Set(outstanding.filter((k) => live.has(k)))
  return (Object.keys(GROUP_KINDS) as AcceptGroup[]).filter((g) => GROUP_KINDS[g].some((k) => need.has(k)))
}

/** Body for POST /v1/policies/accept: only the outstanding kinds, pinned to the versions the buyer was shown. */
export function acceptBody(current: PolicyVersionDto[], outstanding: PolicyKind[]) {
  const live = current.filter((p) => outstanding.includes(p.kind))
  return { kinds: live.map((p) => p.kind), versions: Object.fromEntries(live.map((p) => [p.kind, p.version])) as Partial<Record<PolicyKind, string>> }
}
