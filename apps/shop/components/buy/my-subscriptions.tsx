"use client"

import { useEffect, useState } from "react"
import type { SubscriptionDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Badge, Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { AuthGate } from "./auth-gate"
import { errorText, okText } from "./styles"

export function MySubscriptions({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [subs, setSubs] = useState<SubscriptionDto[] | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => { api.listSubscriptions().then((r) => setSubs(r.subscriptions), () => setErr(true)) }, [])

  async function act(id: string, fn: () => Promise<unknown>) {
    setErr(false)
    try {
      await fn()
      setSubs((await api.listSubscriptions()).subscriptions)
    } catch { setErr(true) }
  }
  const day = (d: string) => new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`))

  return (
    <div className="mx-auto w-full max-w-md space-y-3 p-4" data-testid="my-subscriptions">
      <h1 className="text-xl font-semibold">{t("buy.subs.title")}</h1>
      {err && <p className={errorText} role="alert">{t("buy.subs.error")}</p>}
      {subs && subs.length === 0 && <p className={okText}>{t("buy.subs.none")}</p>}
      {subs?.map((s) => (
        <Card key={s.id}>
          <CardContent className="space-y-2 py-4 text-sm" data-testid="subscription">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{s.recipientName}</span>
              <Badge>{t(`buy.subs.status.${s.status}` as MessageKey)}</Badge>
            </div>
            <p className="text-ink-600">{t(`buy.subs.cadence.${s.cadence}` as MessageKey)}{s.status === "active" ? ` · ${t("buy.subs.next")}: ${day(s.nextDate)}` : ""}</p>
            <ul className="text-ink-600">{s.items.map((i) => <li key={i.variantId}>{i.qty} x {i.name}</li>)}</ul>
            {s.status !== "cancelled" && (
              <div className="flex flex-wrap gap-2">
                {s.status === "active" && <Button variant="outline" className="h-11" onClick={() => void act(s.id, () => api.skipSubscription(s.id))} data-testid="sub-skip">{t("buy.subs.skip")}</Button>}
                {s.status === "active" && <Button variant="outline" className="h-11" onClick={() => void act(s.id, () => api.pauseSubscription(s.id))} data-testid="sub-pause">{t("buy.subs.pause")}</Button>}
                {s.status === "paused" && <Button className="h-11" onClick={() => void act(s.id, () => api.resumeSubscription(s.id))} data-testid="sub-resume">{t("buy.subs.resume")}</Button>}
                <Button variant="outline" className="h-11 text-red-700" onClick={() => void act(s.id, () => api.cancelSubscription(s.id))} data-testid="sub-cancel">{t("buy.subs.cancel")}</Button>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
