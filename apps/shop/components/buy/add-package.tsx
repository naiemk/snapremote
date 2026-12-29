"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import type { RecipientDto } from "@snapremote/schemas"
import { createT, type Locale } from "@snapremote/i18n"
import { Button } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"
import { useStore } from "../../lib/cart-store"
import { AuthGate } from "./auth-gate"
import { errorText, field, okText } from "./styles"

export function AddPackage({ locale, planId }: { locale: Locale; planId: string }) {
  return (
    <AuthGate locale={locale} guest="lazy">
      <Form locale={locale} planId={planId} />
    </AuthGate>
  )
}

function Form({ locale, planId }: { locale: Locale; planId: string }) {
  const t = createT(locale)
  const [recipients, setRecipients] = useState<RecipientDto[] | null>(null)
  const [rid, setRid] = useState("")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const shopRegion = useStore((s) => s.region)

  useEffect(() => {
    api.listRecipients().then((d) => { setRecipients(d.recipients); setRid(d.recipients[0]?.id ?? "") }, () => setRecipients([]))
  }, [])

  async function add() {
    const r = recipients?.find((x) => x.id === rid)
    const addr = r?.addresses[0]
    if (!r || !addr) return setMsg({ ok: false, text: t("buy.add.noAddress") })
    setBusy(true); setMsg(null)
    try {
      await api.ensureGuest()
      const cart = await api.getCart()
      // A delivery holds one package: reuse a delivery of this recipient that has none, else open a new one.
      let delivery = cart.deliveries.find((d) => d.recipientId === r.id && !d.package)
      if (!delivery) {
        const check = await api.serviceArea(addr.id)
        const date = check.orderableDates[0]
        if (!date) return setMsg({ ok: false, text: t("buy.add.noDates") })
        const next = await api.addDelivery({ region: shopRegion ?? undefined, recipientId: r.id, addressId: addr.id, deliveryDate: date, windowId: check.deliveryWindows[0]?.id ?? null })
        delivery = next.deliveries.find((d) => d.recipientId === r.id && !d.package)
      }
      if (!delivery) throw new Error("no delivery")
      await api.addCartPackage(delivery.id, planId, shopRegion ?? undefined)
      setMsg({ ok: true, text: t("shop.pkg.added") })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiFail && e.status < 500 && e.message ? e.message : t("shop.pkg.error") })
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
    <div className="space-y-3" data-testid="add-package">
      <label className="block text-sm">
        {t("buy.add.recipient")}
        <select className={field} value={rid} onChange={(e) => setRid(e.target.value)} data-testid="recipient">
          {recipients.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      <Button className="h-11 w-full" onClick={add} disabled={busy} data-testid="add-package-btn">{t("shop.pkg.add")}</Button>
      {msg && (
        <p className={msg.ok ? okText : errorText} role="status">
          {msg.text}{" "}
          {msg.ok && <Link href="/cart" className="font-medium underline">{t("buy.add.viewCart")}</Link>}
        </p>
      )}
    </div>
  )
}
