"use client"

import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState, type FormEvent } from "react"
import type { OrderDto } from "@snapremote/schemas"
import { CARE_CATEGORIES } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { AuthGate } from "./auth-gate"
import { errorText, field } from "./styles"

export function ReportProblem({ locale, id }: { locale: Locale; id: string }) {
  return <AuthGate locale={locale} guest="accept"><Form locale={locale} id={id} /></AuthGate>
}

function Form({ locale, id }: { locale: Locale; id: string }) {
  const t = createT(locale)
  const router = useRouter()
  const deliveryId = useSearchParams().get("delivery") ?? undefined
  const [order, setOrder] = useState<OrderDto | null>(null)
  const [category, setCategory] = useState<string>("wrong_item")
  const [itemId, setItemId] = useState("")
  const [message, setMessage] = useState("")
  const [photo, setPhoto] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)

  useEffect(() => {
    api.getOrder(id).then(setOrder, () => setErr(true))
  }, [id])

  const items = order?.deliveries.find((d) => d.id === deliveryId)?.items ?? []

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(false)
    try {
      const r = await api.createIssue({
        orderId: id,
        deliveryId,
        orderItemId: itemId || undefined,
        category,
        message,
        attachments: photo.trim() ? [photo.trim()] : [],
      })
      router.push(`/account/issues?issue=${r.issue.id}`)
    } catch {
      setErr(true)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto w-full max-w-md space-y-3 p-4" data-testid="report-form">
      <h1 className="text-xl font-semibold">{t("buy.care.title")}</h1>
      {err && <p className={errorText} role="alert">{t("buy.care.error")}</p>}
      <Card>
        <CardContent className="space-y-3 py-4">
          <label className="block space-y-1 text-sm">
            <span>{t("buy.care.category")}</span>
            <select className={field} value={category} onChange={(e) => setCategory(e.target.value)} data-testid="report-category">
              {CARE_CATEGORIES.map((c) => <option key={c} value={c}>{t(`buy.care.cat.${c}` as MessageKey)}</option>)}
            </select>
          </label>
          {items.length > 0 && (
            <label className="block space-y-1 text-sm">
              <span>{t("buy.care.line")}</span>
              <select className={field} value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">{t("buy.care.wholeDelivery")}</option>
                {items.map((it) => <option key={it.id} value={it.id}>{it.qty} x {it.name[locale] ?? it.name.en ?? Object.values(it.name)[0]}</option>)}
              </select>
            </label>
          )}
          <label className="block space-y-1 text-sm">
            <span>{t("buy.care.message")}</span>
            <textarea className={`${field} h-28 py-2`} dir="auto" required minLength={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} data-testid="report-message" />
          </label>
          <label className="block space-y-1 text-sm">
            <span>{t("buy.care.photoUrl")}</span>
            <input className={field} dir="ltr" type="url" pattern="https://.*" value={photo} onChange={(e) => setPhoto(e.target.value)} />
          </label>
          <Button type="submit" className="h-11 w-full" disabled={busy || !order} data-testid="report-submit">{t("buy.care.submit")}</Button>
        </CardContent>
      </Card>
    </form>
  )
}
