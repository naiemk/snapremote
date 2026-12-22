"use client"

import { useState } from "react"
import { createPortal } from "react-dom"
import { ChevronDown, MapPin, X } from "lucide-react"
import { createT, type Locale } from "@snapremote/i18n"
import type { DeliveryCountry } from "@snapremote/schemas/addresses"
import { Input } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"
import { closePicker, openPicker, placeOf, refreshRecipients, selectRecipient, useStore } from "../../lib/cart-store"
import { AddressFields, pinPayload, type AddressDraft } from "../recipients/address-fields"

/** Inline create-recipient form: starts the guest session, saves recipient plus address, then resumes the pending add. */
function NewRecipient({ locale, country, addLabel }: { locale: Locale; country: DeliveryCountry; addLabel: string }) {
  const t = createT(locale)
  const [name, setName] = useState("")
  const [draft, setDraft] = useState<AddressDraft>({ fields: {}, pin: null })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!name.trim()) return setErr(t("rcp.name"))
    setBusy(true); setErr(null)
    try {
      await api.ensureGuest()
      const r = await api.createRecipient({ name: name.trim(), countryCode: country })
      await api.createAddress(r.id, { countryCode: country, fields: draft.fields, ...pinPayload(draft.pin) })
      await refreshRecipients()
      selectRecipient(r.id)
    } catch (e) {
      setErr(e instanceof ApiFail && e.message ? e.message : t("shop.hm.error"))
    } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3" data-testid="new-recipient">
      <div className="space-y-1">
        <label htmlFor="nr-name" className="text-sm font-medium">{t("rcp.name")} *</label>
        <Input id="nr-name" data-testid="nr-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </div>
      <AddressFields country={country} value={draft} onChange={setDraft} t={t} showLocate />
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      <button type="button" data-testid="nr-save" disabled={busy} onClick={save} className="w-full rounded-2xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "…" : addLabel}</button>
    </div>
  )
}

export type PickerLabels = { deliverTo: string; choose: string; title: string; hint: string; addRecipient: string; close: string }

/** Header "Deliver to" chip plus the bottom-sheet recipient chooser. */
export function DeliveryPicker({ labels, locale, country }: { labels: PickerLabels; locale: Locale; country: DeliveryCountry }) {
  const recipients = useStore((s) => s.recipients) ?? []
  const rid = useStore((s) => s.recipientId)
  const open = useStore((s) => s.pickerOpen)
  const [adding, setAdding] = useState(false)
  const current = recipients.find((r) => r.id === rid)
  const place = current ? placeOf(current) : ""
  return (
    <>
      <button type="button" onClick={openPicker} data-testid="deliver-to" className="flex w-full min-w-0 items-center gap-1.5 text-start">
        <MapPin className="size-4 shrink-0 text-brand-600" />
        <span className="min-w-0 leading-tight">
          <span className="block text-[11px] text-ink-400">{labels.deliverTo}</span>
          <span className="block truncate text-sm font-semibold text-ink-900">
            {current ? [current.name, place].filter(Boolean).join(" · ") : labels.choose}
          </span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-ink-400" />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center" onClick={() => { setAdding(false); closePicker() }}>
          <div role="dialog" aria-label={labels.title} onClick={(e) => e.stopPropagation()} className="max-h-[80svh] w-full max-w-md overflow-auto rounded-t-3xl bg-white p-5 md:rounded-3xl">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-base font-bold">{labels.title}</h2>
              <button type="button" onClick={closePicker} aria-label={labels.close} className="rounded-full p-1 hover:bg-surface-100"><X className="size-5" /></button>
            </div>
            <p className="mb-3 text-sm text-ink-600">{labels.hint}</p>
            {recipients.length > 0 && !adding ? (
              <>
                <ul className="space-y-2">
                  {recipients.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => selectRecipient(r.id)} className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-start text-sm ${r.id === rid ? "border-brand-600 bg-brand-50" : "border-line-200"}`}>
                        <span className="font-medium">{r.name}</span>
                        <span className="text-ink-400">{placeOf(r)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={() => setAdding(true)} className="mt-3 block w-full rounded-2xl bg-brand-600 px-4 py-3 text-center text-sm font-semibold text-white">{labels.addRecipient}</button>
              </>
            ) : (
              <NewRecipient locale={locale} country={country} addLabel={createT(locale)("rcp.save")} />
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
