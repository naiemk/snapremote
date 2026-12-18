"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import type { SubscriptionDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Badge, Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"
import { AuthGate } from "./auth-gate"
import { PolicyAccept, usePolicyAccept } from "./policy-accept"
import { errorText, okText } from "./styles"

export function MySubscriptions({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [subs, setSubs] = useState<SubscriptionDto[] | null>(null)
  const [err, setErr] = useState<"generic" | "paused_by_ops" | null>(null)
  // One idempotency key per skip action, kept until it succeeds so a retry replays instead of skipping twice.
  const pa = usePolicyAccept({ auto: false })
  const skipKeys = useRef(new Map<string, string>())
  useEffect(() => { api.listSubscriptions().then((r) => setSubs(r.subscriptions), () => setErr("generic")) }, [])
  // A subscription paused because policies changed: the buyer accepts here, then resumes.
  const needsPolicies = !!subs?.some((s) => s.status === "paused" && s.pauseReason === "policies_required")
  useEffect(() => { if (needsPolicies) void pa.reload() }, [needsPolicies, pa.reload])

  async function act(id: string, fn: () => Promise<unknown>) {
    setErr(null)
    try {
      await fn()
      setSubs((await api.listSubscriptions()).subscriptions)
    } catch (e) {
      if (e instanceof ApiFail && (e.code === "policies_required" || e.code === "attestation_required")) void pa.reload()
      setErr(e instanceof ApiFail && e.code === "paused_by_ops" ? "paused_by_ops" : "generic")
    }
  }
  async function resume(id: string) {
    if (pa.groups.length > 0) {
      try { await pa.accept() } catch { setErr("generic"); return }
    }
    await act(id, () => api.resumeSubscription(id))
  }
  const skipKey = (id: string) => {
    let k = skipKeys.current.get(id)
    if (!k) { k = crypto.randomUUID(); skipKeys.current.set(id, k) }
    return k
  }
  const day = (d: string) => new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`))

  return (
    <div className="mx-auto w-full max-w-md space-y-3 p-4" data-testid="my-subscriptions">
      <h1 className="text-xl font-semibold">{t("buy.subs.title")}</h1>
      {err && <p className={errorText} role="alert">{err === "paused_by_ops" ? t("buy.subs.pausedByOps") : t("buy.subs.error")}</p>}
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
            {s.cycles.filter((c) => c.orderId && c.paymentState === "awaiting_payment").map((c) => (
              <p key={c.orderId!} className="rounded-lg bg-surface-100 p-2">
                {t("buy.subs.unpaid")} {day(c.cycleDate)}.{" "}
                <Link className="font-medium underline" href={`/checkout/pay?order=${c.orderId}`} data-testid="sub-pay">{t("buy.subs.pay")}</Link>
              </p>
            ))}
            {s.status === "paused" && s.pauseReason === "policies_required" && (
              <div className="rounded-lg bg-surface-100 p-3">
                <p className="mb-2 text-xs text-ink-600">{t("compliance.subs.paused")}</p>
                <PolicyAccept locale={locale} state={pa} card={false} />
              </div>
            )}
            {s.status !== "cancelled" && (
              <div className="flex flex-wrap gap-2">
                {s.status === "active" && <Button variant="outline" className="h-11" onClick={() => void act(s.id, () => api.skipSubscription(s.id, skipKey(s.id)).then((r) => { skipKeys.current.delete(s.id); return r }))} data-testid="sub-skip">{t("buy.subs.skip")}</Button>}
                {s.status === "active" && <Button variant="outline" className="h-11" onClick={() => void act(s.id, () => api.pauseSubscription(s.id))} data-testid="sub-pause">{t("buy.subs.pause")}</Button>}
                {s.status === "paused" && <Button className="h-11" disabled={s.pauseReason === "policies_required" && pa.needsAccept} onClick={() => void resume(s.id)} data-testid="sub-resume">{t("buy.subs.resume")}</Button>}
                <Button variant="outline" className="h-11 text-red-700" onClick={() => void act(s.id, () => api.cancelSubscription(s.id))} data-testid="sub-cancel">{t("buy.subs.cancel")}</Button>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
