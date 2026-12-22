"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { createT, type Locale } from "@snapremote/i18n"
import { api } from "../../lib/api"
import { AuthGate } from "./auth-gate"

function Claim({ locale, token }: { locale: Locale; token: string }) {
  const t = createT(locale)
  const [state, setState] = useState<{ kind: "busy" } | { kind: "done"; n: number } | { kind: "error" }>({ kind: "busy" })
  useEffect(() => {
    api.claimGuestOrders(token).then((r) => setState({ kind: "done", n: r.claimed }), () => setState({ kind: "error" }))
  }, [token])
  if (state.kind === "busy") return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (state.kind === "error") return <p className="text-sm text-red-700" role="alert">{t("claim.error")}</p>
  return (
    <div className="space-y-3">
      <p className="text-sm" data-testid="claim-result">{state.n > 0 ? t("claim.done", { n: state.n }) : t("claim.none")}</p>
      <Link className="underline" href="/orders">{t("claim.view")}</Link>
    </div>
  )
}

/** Opened from the link in a guest receipt mail: signs the buyer in (never as a guest), then moves those orders to the account. */
export function ClaimOrders({ locale, token }: { locale: Locale; token: string }) {
  const t = createT(locale)
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-xl font-semibold">{t("claim.title")}</h1>
      <p className="text-sm text-ink-600">{t("claim.body")}</p>
      <AuthGate locale={locale}><Claim locale={locale} token={token} /></AuthGate>
    </div>
  )
}
