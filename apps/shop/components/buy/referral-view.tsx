"use client"

import { useEffect, useRef, useState } from "react"
import type { MyReferralDto } from "@snapremote/schemas"
import { createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { AuthGate } from "./auth-gate"
import { errorText, field, okText } from "./styles"

export function ReferralView({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Inner locale={locale} /></AuthGate>
}

const CLAIM_ERR: Record<string, string> = {
  self_referral: "buy.referral.errSelf",
  not_a_new_customer: "buy.referral.errNew",
  unknown_code: "buy.referral.errUnknown",
  already_referred: "buy.referral.errTaken",
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [me, setMe] = useState<MyReferralDto | null>(null)
  const [copied, setCopied] = useState(false)
  const [code, setCode] = useState("")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const key = useRef(crypto.randomUUID())
  const load = () => { api.getMyReferral().then(setMe).catch(() => setMsg({ ok: false, text: t("buy.referral.error") })) }
  useEffect(load, [])
  if (!me) return msg ? <p className={errorText}>{msg.text}</p> : null
  const link = `${window.location.origin}${me.sharePath}`

  async function copy() {
    await navigator.clipboard?.writeText(link)
    setCopied(true)
  }
  async function share() {
    if (navigator.share) await navigator.share({ text: t("buy.referral.shareText", { code: me!.code }), url: link }).catch(() => undefined)
    else await copy()
  }
  async function claim() {
    try {
      await api.claimReferral({ code: code.trim().toUpperCase(), idempotencyKey: key.current })
      setMsg({ ok: true, text: t("buy.referral.claimed") })
      load()
    } catch (e) {
      const c = (e as { code?: string }).code ?? ""
      setMsg({ ok: false, text: t((CLAIM_ERR[c] ?? "buy.referral.error") as "buy.referral.error") })
      key.current = crypto.randomUUID()
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">{t("buy.referral.title")}</h1>
      <p className="text-sm text-ink-600">{t("buy.referral.intro")}</p>
      <Card>
        <CardContent className="space-y-3 py-4">
          <p className="text-xs text-ink-600">{t("buy.referral.yourCode")}</p>
          <p className="text-2xl font-bold tracking-widest" dir="ltr" data-testid="referral-code">{me.code}</p>
          <p className="break-all text-xs text-ink-600" dir="ltr">{link}</p>
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1" onClick={copy}>{copied ? t("buy.referral.copied") : t("buy.referral.copy")}</Button>
            <Button className="h-11 flex-1" onClick={share}>{t("buy.referral.share")}</Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid grid-cols-3 gap-2 py-4 text-center text-sm">
          <div><p className="text-lg font-semibold">{me.invited}</p><p className="text-xs text-ink-600">{t("buy.referral.invited")}</p></div>
          <div><p className="text-lg font-semibold">{me.rewarded}</p><p className="text-xs text-ink-600">{t("buy.referral.rewarded")}</p></div>
          <div>
            <p className="text-lg font-semibold">{me.earned.length ? me.earned.map((e) => formatMinor(e.amountMinor, e.currency, locale)).join(" · ") : "0"}</p>
            <p className="text-xs text-ink-600">{t("buy.referral.earned")}</p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-1 py-4 text-sm">
          <p className="font-medium">{t("buy.referral.rewardsTitle")}</p>
          {me.rewards.map((r) => <p key={r.currency}>{t("buy.referral.rewardLine", { amount: formatMinor(r.amountMinor, r.currency, locale) })}</p>)}
          <p className="text-xs text-ink-600">{t("buy.referral.rules")}</p>
        </CardContent>
      </Card>
      {!me.referredByAnyone && (
        <Card>
          <CardContent className="space-y-3 py-4">
            <p className="font-medium">{t("buy.referral.claimTitle")}</p>
            <p className="text-sm text-ink-600">{t("buy.referral.claimBody")}</p>
            <input className={field} dir="ltr" value={code} maxLength={12} placeholder={t("buy.referral.claimPh")} onChange={(e) => setCode(e.target.value)} />
            <Button className="h-11 w-full" disabled={code.trim().length < 6} onClick={claim}>{t("buy.referral.claimSubmit")}</Button>
          </CardContent>
        </Card>
      )}
      {me.referredByAnyone && <p className={okText}>{t("buy.referral.alreadyClaimed")}</p>}
      {msg && <p className={msg.ok ? okText : errorText} role="status">{msg.text}</p>}
    </div>
  )
}
