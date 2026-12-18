"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import type { DeliveryWindowDto, RecipientDto } from "@snapremote/schemas"
import { createT, type Locale } from "@snapremote/i18n"
import { Button } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"
import { candidateDates } from "../../lib/dates"
import { AuthGate } from "./auth-gate"
import { errorText, field, okText } from "./styles"

export type VariantOption = { id: string; label: string; price: string }

export function AddToCart({ locale, variants }: { locale: Locale; variants: VariantOption[] }) {
  return (
    <AuthGate locale={locale}>
      <AddForm locale={locale} variants={variants} />
    </AuthGate>
  )
}

function AddForm({ locale, variants }: { locale: Locale; variants: VariantOption[] }) {
  const t = createT(locale)
  const [recipients, setRecipients] = useState<RecipientDto[] | null>(null)
  const [rid, setRid] = useState("")
  const [variantId, setVariantId] = useState(variants[0]?.id ?? "")
  const [qty, setQty] = useState(1)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [windows, setWindows] = useState<DeliveryWindowDto[]>([])
  const [windowId, setWindowId] = useState("")

  useEffect(() => {
    api.listRecipients().then((d) => { setRecipients(d.recipients); setRid(d.recipients[0]?.id ?? "") }, () => setRecipients([]))
  }, [])

  // Load the delivery windows of the selected recipient's first address, so the buyer can pick one.
  useEffect(() => {
    const addr = recipients?.find((x) => x.id === rid)?.addresses[0]
    setWindows([]); setWindowId("")
    if (!addr) return
    let live = true
    api.serviceArea(addr.id).then((c) => {
      if (!live) return
      setWindows(c.deliveryWindows); setWindowId(c.deliveryWindows[0]?.id ?? "")
    }, () => undefined)
    return () => { live = false }
  }, [recipients, rid])

  async function add() {
    const r = recipients?.find((x) => x.id === rid)
    if (!r) return
    setBusy(true); setMsg(null)
    try {
      const addr = r.addresses[0]
      if (!addr) return setMsg({ ok: false, text: t("buy.add.noAddress") })
      let cart = await api.getCart()
      // One open delivery per recipient: add to it, or open one for the earliest orderable day.
      let delivery = cart.deliveries.find((d) => d.recipientId === r.id)
      if (!delivery) {
        const check = await api.serviceArea(addr.id)
        const date = candidateDates(check.deliveryDays, new Date())[0]
        if (!date) return setMsg({ ok: false, text: t("buy.add.noDates") })
        cart = await api.addDelivery({ recipientId: r.id, addressId: addr.id, deliveryDate: date, windowId: windowId || (check.deliveryWindows[0]?.id ?? null) })
        delivery = cart.deliveries.find((d) => d.recipientId === r.id)
      }
      if (!delivery) throw new Error("no delivery")
      await api.addItem(delivery.id, { variantId, qty })
      setMsg({ ok: true, text: t("buy.add.added") })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiFail && e.status < 500 && e.message ? e.message : t("buy.add.error") })
    } finally { setBusy(false) }
  }

  if (!recipients) return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (recipients.length === 0)
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-600">{t("buy.add.noRecipients")}</p>
        <Button asChild variant="outline" className="h-11"><Link href="/recipients/new">{t("buy.add.addRecipient")}</Link></Button>
      </div>
    )
  return (
    <div className="space-y-3" data-testid="add-to-cart">
      {variants.length > 1 && (
        <label className="block text-sm">
          {t("buy.add.variant")}
          <select className={field} value={variantId} onChange={(e) => setVariantId(e.target.value)} data-testid="variant">
            {variants.map((v) => <option key={v.id} value={v.id}>{v.label} ({v.price})</option>)}
          </select>
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          {t("buy.add.recipient")}
          <select className={field} value={rid} onChange={(e) => setRid(e.target.value)} data-testid="recipient">
            {recipients.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          {t("buy.add.qty")}
          <input className={field} type="number" inputMode="numeric" min={1} max={99} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} />
        </label>
      </div>
      {windows.length > 0 && (
        <label className="block text-sm">
          {t("buy.cart.window")}
          <select className={field} value={windowId} onChange={(e) => setWindowId(e.target.value)} data-testid="window">
            {windows.map((w) => <option key={w.id} value={w.id}>{w.label} ({w.startsAt.slice(0, 5)}-{w.endsAt.slice(0, 5)})</option>)}
          </select>
        </label>
      )}
      <Button className="h-11 w-full" onClick={add} disabled={busy} data-testid="add-to-cart-btn">{t("buy.add.title")}</Button>
      {msg && (
        <p className={msg.ok ? okText : errorText} role="status">
          {msg.text}{" "}
          {msg.ok && <Link href="/cart" className="font-medium underline">{t("buy.add.viewCart")}</Link>}
        </p>
      )}
    </div>
  )
}
