"use client"

import { useEffect, useState } from "react"
import type { DeliveryCountry } from "@snapremote/schemas/addresses"
import { createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"
import { AddressFields, pinPayload, type AddressDraft } from "./address-fields"

type Page = Awaited<ReturnType<typeof api.getConfirm>>

/** Public single-use confirm-address page. No sign-in. */
export function ConfirmForm({ locale, token }: { locale: Locale; token: string }) {
  const t = createT(locale)
  const [page, setPage] = useState<Page | null>(null)
  const [draft, setDraft] = useState<AddressDraft>({ fields: {}, pin: null })
  const [status, setStatus] = useState<"loading" | "form" | "done" | "invalid" | "expired" | "disabled" | "error">("loading")
  const [editing, setEditing] = useState(false)

  const failStatus = (e: unknown) => (e instanceof ApiFail ? (e.status === 410 ? "expired" : e.status === 409 ? "disabled" : e.status === 404 ? "invalid" : "error") : "error")
  useEffect(() => {
    api.getConfirm(token).then(
      (p) => { setPage(p); setDraft({ fields: p.fields, pin: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null }); setStatus("form") },
      (e: unknown) => setStatus(failStatus(e)),
    )
  }, [token])

  async function submit(correct: boolean) {
    try {
      await api.submitConfirm(token, correct ? { fields: draft.fields, ...pinPayload(draft.pin) } : {})
      setStatus("done")
    } catch (e) { setStatus(failStatus(e)) }
  }

  if (status === "loading") return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (status === "done") return <p role="status" className="text-sm text-green-700">{t("confirm.done")}</p>
  if (status === "invalid") return <p className="text-sm text-red-600">{t("confirm.invalid")}</p>
  if (status === "expired") return <p className="text-sm text-red-600">{t("confirm.expired")}</p>
  if (status === "disabled") return <p className="text-sm text-red-600">{t("confirm.disabled")}</p>
  if (status === "error" || !page) return <p className="text-sm text-red-600">{t("rcp.error")}</p>
  return (
    <Card>
      <CardContent className="space-y-4 py-4">
        <p className="text-sm">{t("confirm.intro", { name: page.recipientName })}</p>
        <AddressFields country={page.countryCode as DeliveryCountry} locale={locale} value={draft} onChange={(v) => { setDraft(v); setEditing(true) }} t={t} showLocate />
        <div className="flex flex-wrap gap-2">
          <Button data-testid="confirm-ok" disabled={editing} onClick={() => submit(false)}>{t("confirm.ok")}</Button>
          <Button variant="outline" disabled={!editing} onClick={() => submit(true)}>{t("confirm.correct")}</Button>
        </div>
      </CardContent>
    </Card>
  )
}
