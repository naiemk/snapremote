"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import type { PolicyKind, PolicyVersionDto } from "@snapremote/schemas"
import { createT, type Locale } from "@snapremote/i18n"
import { Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { GROUP_LINKS, acceptBody, outstandingGroups, type AcceptGroup } from "../../lib/compliance"

/** Outstanding-policy state shared by checkout, the cart's subscribe flow and the subscriptions page. */
export function usePolicyAccept(opts: { auto?: boolean } = {}) {
  const auto = opts.auto ?? true
  const [policies, setPolicies] = useState<PolicyVersionDto[]>([])
  const [outstanding, setOutstanding] = useState<PolicyKind[]>([])
  const [ticked, setTicked] = useState<Partial<Record<AcceptGroup, boolean>>>({})
  // A failure here is not fatal: the API still enforces acceptance and its message is shown.
  const reload = useCallback(async () => {
    try {
      const [p, m] = await Promise.all([api.listPolicies(), api.myPolicies()])
      setPolicies(p.policies); setOutstanding(m.outstanding)
    } catch { setPolicies([]); setOutstanding([]) }
  }, [])
  useEffect(() => { if (auto) void reload() }, [auto, reload])
  const groups = outstandingGroups(policies, outstanding)
  const needsAccept = groups.some((g) => !ticked[g])
  /** Records acceptance of everything outstanding; throws if the API refuses. */
  const accept = useCallback(async () => {
    if (groups.length === 0) return
    await api.acceptPolicies(acceptBody(policies, outstanding))
    setOutstanding([])
  }, [groups.length, policies, outstanding])
  return { policies, outstanding, ticked, setTicked, groups, needsAccept, reload, accept }
}
export type PolicyAcceptState = ReturnType<typeof usePolicyAccept>

/** The tick boxes for the policies the buyer still has to accept. Renders nothing when none are outstanding. */
export function PolicyAccept({ locale, state, busy, card = true }: { locale: Locale; state: PolicyAcceptState; busy?: boolean; card?: boolean }) {
  const t = createT(locale)
  const { groups, ticked, setTicked, needsAccept } = state
  if (groups.length === 0) return null
  const body = (
    <div className="space-y-2" data-testid="policy-accept">
      <h2 className="font-semibold">{t("compliance.checkout.title")}</h2>
      <p className="text-xs text-ink-600">{t("compliance.checkout.intro")}</p>
      {groups.map((g) => (
        <div key={g} className="space-y-1">
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={!!ticked[g]} disabled={busy} onChange={(e) => setTicked((x) => ({ ...x, [g]: e.target.checked }))} data-testid={`accept-${g}`} />
            <span>{t(g === "terms" ? "compliance.accept.terms" : g === "refunds" ? "compliance.accept.refunds" : "compliance.accept.attestation")}</span>
          </label>
          {GROUP_LINKS[g].length > 0 && (
            <p className="ps-7 text-xs">
              {GROUP_LINKS[g].map((l, i) => (
                <span key={l.kind}>{i > 0 && " · "}<Link href={l.href} target="_blank" className="underline">{t(l.kind === "terms" ? "nav.terms" : l.kind === "privacy" ? "nav.privacy" : "nav.refunds")}</Link></span>
              ))}
            </p>
          )}
        </div>
      ))}
      {needsAccept && <p className="text-xs text-ink-600">{t("compliance.accept.needed")}</p>}
    </div>
  )
  return card ? <Card><CardContent className="py-4">{body}</CardContent></Card> : body
}
