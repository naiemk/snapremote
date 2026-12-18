"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api, type CryptoInvoice } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { AuthGate } from "./auth-gate"
import { errorText } from "./styles"

/** Hosted invoice status page: address, amount, network, expiry countdown. Polls so a payment shows up without a reload. */
export function CryptoInvoiceView({ locale, providerId }: { locale: Locale; providerId: string }) {
  return <AuthGate locale={locale}><Inner locale={locale} providerId={providerId} /></AuthGate>
}

const SCENARIOS = ["exact", "under", "over", "late", "expire"] as const

function Inner({ locale, providerId }: { locale: Locale; providerId: string }) {
  const t = createT(locale)
  const [inv, setInv] = useState<CryptoInvoice | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [copied, setCopied] = useState(false)

  const load = useCallback(() => api.cryptoInvoice(providerId).then((r) => { setInv(r); setFailed(false) }, () => setFailed(true)), [providerId])
  useEffect(() => { void load() }, [load])
  const settled = inv !== null && (inv.state === "paid" || inv.state === "overpaid")
  useEffect(() => {
    if (settled) return
    const id = setInterval(() => void load(), 5000)
    return () => clearInterval(id)
  }, [load, settled])
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  if (failed && !inv) return <p className={errorText} role="alert">{t("buy.crypto.loadError")}</p>
  if (!inv) return <p className="text-sm text-ink-600" role="status">{t("buy.return.working")}</p>

  const left = Math.max(0, Math.floor((new Date(inv.expiresAt).getTime() - now) / 1000))
  const clock = `${String(Math.floor(left / 3600)).padStart(2, "0")}:${String(Math.floor((left % 3600) / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`
  const expired = inv.state === "expired" || (inv.state === "open" && left === 0)
  // A paid/overpaid invoice can still carry an anomaly: the money went to the wallet (order unpaid) or is under review.
  const state = expired ? "expired" : inv.anomaly === "credited_to_wallet" ? "creditedToWallet" : inv.anomaly === "needs_review" ? "needsReview" : inv.state

  async function copy() {
    try { await navigator.clipboard.writeText(inv!.address); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* clipboard unavailable */ }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-600">{t("buy.crypto.intro")}</p>
      <p className={state === "expired" || state === "underpaid" || state === "creditedToWallet" || state === "needsReview" ? "rounded-xl bg-amber-50 p-3 text-sm text-amber-900" : state === "open" ? "text-sm font-medium" : "rounded-xl bg-green-50 p-3 text-sm text-green-800"} role="status" data-testid="crypto-state" data-state={state}>
        {t(`buy.crypto.state.${state}`)}
      </p>
      <Card>
        <CardContent className="space-y-3 py-4">
          <dl className="space-y-3 text-sm">
            <div><dt className="text-ink-600">{t("buy.crypto.amount")}</dt><dd className="text-lg font-semibold" dir="ltr" data-testid="crypto-amount">{inv.assetAmount} {inv.asset}</dd></div>
            <div><dt className="text-ink-600">{t("buy.crypto.worth")}</dt><dd>{formatMinor(inv.amountMinor, inv.currency, locale)}</dd></div>
            <div><dt className="text-ink-600">{t("buy.crypto.network")}</dt><dd className="capitalize" dir="ltr">{inv.network}</dd></div>
            <div>
              <dt className="text-ink-600">{t("buy.crypto.address")}</dt>
              <dd className="break-all font-mono text-xs" dir="ltr" data-testid="crypto-address">{inv.address}</dd>
              <Button variant="outline" className="mt-2 h-11 w-full" onClick={copy}>{copied ? t("buy.crypto.copied") : t("buy.crypto.copy")}</Button>
            </div>
            {state === "open" && <div><dt className="text-ink-600">{t("buy.crypto.expires")}</dt><dd className="font-mono text-lg" dir="ltr" data-testid="crypto-countdown">{clock}</dd></div>}
          </dl>
          {state === "expired" && <p className="text-xs text-ink-600">{t("buy.crypto.expired")}</p>}
        </CardContent>
      </Card>
      <div className="flex flex-col gap-2 sm:flex-row">
        {inv.orderId && <Button asChild className="h-11"><Link href={`/orders/${inv.orderId}`}>{t("buy.crypto.viewOrder")}</Link></Button>}
        <Button asChild variant="outline" className="h-11"><Link href="/account/wallet">{t("buy.crypto.viewWallet")}</Link></Button>
      </div>
      {inv.simulatable && (
        <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3" data-testid="crypto-simulate">
          <p className="text-xs text-amber-900">{t("buy.crypto.simNote")}</p>
          <div className="flex flex-wrap gap-2">
            {SCENARIOS.map((s) => (
              <Button key={s} variant="outline" className="h-11 bg-white" onClick={() => api.simulateCrypto(providerId, s).then(setInv, () => setFailed(true))} data-testid={`simulate-${s}`}>
                {t(`buy.crypto.sim.${s}`)}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
