"use client"

import { useSearchParams } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import type { OrderDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Badge, Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { canCancelOrder, trackingUrl } from "../../lib/orders"
import { AuthGate } from "./auth-gate"
import { PushOptIn } from "./push-optin"
import { errorText, okText } from "./styles"

import { ReviewForm } from "./review-form"

export function OrderDetail({ locale, id }: { locale: Locale; id: string }) {
  return <AuthGate locale={locale} guest="accept"><Detail locale={locale} id={id} /></AuthGate>
}

function Detail({ locale, id }: { locale: Locale; id: string }) {
  const t = createT(locale)
  const placed = useSearchParams().get("placed")
  const [o, setO] = useState<OrderDto | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => api.getOrder(id).then(setO, () => setMsg({ ok: false, text: t("buy.orders.error") })), [id])
  useEffect(() => { void load() }, [load])

  // A pending capture settles via webhook: poll lightly until the order is paid.
  useEffect(() => {
    if (placed !== "pending" || o?.state !== "awaiting_payment") return
    const h = setInterval(() => void load(), 5000)
    return () => clearInterval(h)
  }, [placed, o?.state, load])

  async function cancel() {
    setBusy(true); setMsg(null)
    try {
      const r = await api.cancelOrder(id)
      setO(r.order)
      setMsg({ ok: true, text: t("buy.orders.cancelled", { amount: formatMinor(r.refundedMinor, r.order.currency, locale) }) })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiFail && e.status === 409 ? t("buy.orders.cancelLocked") : t("buy.cart.error") })
    } finally { setBusy(false) }
  }
  async function share(deliveryId: string) {
    try {
      const { token } = await api.trackingLink(deliveryId)
      const url = trackingUrl(location.origin, token)
      try { await navigator.clipboard.writeText(url) } catch { /* clipboard may be unavailable; the URL is shown below */ }
      setMsg({ ok: true, text: t("buy.orders.copied", { url }) })
    } catch { setMsg({ ok: false, text: t("buy.cart.error") }) }
  }

  if (!o) return msg ? <p className={errorText}>{msg.text}</p> : <p className="text-sm text-ink-600">{t("common.loading")}</p>
  const money = (n: number) => formatMinor(n, o.currency, locale)
  return (
    <div className="space-y-4" data-testid="order">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold" dir="ltr">{t("buy.orders.ref", { ref: o.ref })}</h1>
        <Badge variant="outline" data-testid="order-state">{t(`buy.state.order.${o.state}` as MessageKey)}</Badge>
      </div>
      {o.complianceHold && (
        <div className="space-y-1 rounded-2xl border border-line-200 bg-surface-100 p-3 text-sm" role="status" data-testid="compliance-hold">
          <p className="font-medium">{t("compliance.hold.title")}</p>
          <p className="text-ink-600">{t("compliance.hold.body")}</p>
        </div>
      )}
      {placed === "1" && o.state !== "awaiting_payment" && <p className={okText} role="status">{t("buy.orders.thanks")}</p>}
      {placed === "1" && o.state !== "awaiting_payment" && <PushOptIn locale={locale} />}
      {placed === "pending" && o.state === "awaiting_payment" && <p className={okText} role="status">{t("buy.return.pending")}</p>}
      {msg && <p className={msg.ok ? okText : errorText} role="status" dir="auto">{msg.text}</p>}
      {o.deliveries.map((d) => (
        <Card key={d.id}>
          <CardContent className="space-y-2 py-4" data-testid="order-delivery">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-medium">{d.recipientName}</p>
                <p className="text-xs text-ink-600" dir="ltr">{t("buy.orders.delivery", { ref: d.ref })} · {d.asap ? t("buy.asap") : d.deliveryDate}</p>
              </div>
              <Badge data-testid="delivery-state">{t(`buy.state.delivery.${d.state}` as MessageKey)}</Badge>
            </div>
            <ul className="divide-y divide-line-200 text-sm">
              {d.items.map((it) => (
                <li key={it.id} className="flex justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate">{it.qty} x {it.name[locale] ?? it.name.en ?? Object.values(it.name)[0]}</span>
                  <span>{money(it.lineTotalMinor)}</span>
                </li>
              ))}
            </ul>
            {d.giftMessage && <p className="whitespace-pre-wrap text-xs text-ink-600" dir="auto">{t("buy.orders.gift", { text: d.giftMessage })}</p>}
            {d.giftCard && <p className="text-xs text-ink-600">{t("buy.orders.card", { card: t(`buy.cart.card.${d.giftCard}` as MessageKey) })}</p>}
            {d.hidePrices && <p className="text-xs text-ink-600">{t("buy.orders.hidePrices")}</p>}
            {o.state !== "awaiting_payment" && (
              <a href={`/orders/${o.id}/report?delivery=${d.id}`} className="flex h-11 w-full items-center justify-center rounded-md border border-line-200 text-sm" data-testid="report-problem">{t("buy.care.report")}</a>
            )}
            {d.state === "delivered" && <ReviewPrompt locale={locale} deliveryId={d.id} recipientName={d.recipientName} />}
            {d.state !== "cancelled" && (
              <Button variant="outline" className="h-11 w-full" onClick={() => share(d.id)} data-testid="share-tracking">{t("buy.orders.share")}</Button>
            )}
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardContent className="space-y-1 py-4 text-sm">
          <div className="flex justify-between"><span className="text-ink-600">{t("buy.co.subtotal")}</span><span>{money(o.subtotalMinor)}</span></div>
          <div className="flex justify-between"><span className="text-ink-600">{t("buy.orders.fee")}</span><span>{o.deliveryFeeMinor === 0 ? t("buy.co.free") : money(o.deliveryFeeMinor)}</span></div>
          <div className="flex justify-between border-t border-line-200 pt-2 text-base font-semibold"><span>{t("buy.co.total")}</span><span>{money(o.totalMinor)}</span></div>
        </CardContent>
      </Card>
      {canCancelOrder(o) && (
        <Button variant="outline" className="h-11 w-full text-red-700" disabled={busy} onClick={cancel} data-testid="cancel-order">{t("buy.orders.cancel")}</Button>
      )}
    </div>
  )
}

/** Prompt after delivery; collapsed until tapped so the order page stays short. */
function ReviewPrompt({ locale, deliveryId, recipientName }: { locale: Locale; deliveryId: string; recipientName: string | null }) {
  const t = createT(locale)
  const [open, setOpen] = useState(false)
  if (!open) return <Button className="h-11 w-full" onClick={() => setOpen(true)} data-testid="review-open">{t("buy.reviews.promptTitle")}</Button>
  return <ReviewForm locale={locale} deliveryId={deliveryId} recipientName={recipientName} />
}
