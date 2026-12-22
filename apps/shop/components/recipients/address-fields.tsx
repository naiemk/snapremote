"use client"

import { ADDRESS_FORMS, type DeliveryCountry } from "@snapremote/schemas/addresses"
import { Input } from "@snapremote/ui"
import type { MessageKey, TFunction } from "@snapremote/i18n"
import { PinPicker, type Pin } from "./pin-picker"

export type AddressDraft = { fields: Record<string, string>; pin: Pin }

/** Country-specific address form, rendered from the same ADDRESS_FORMS the API validates with. */
export function AddressFields({ country, mapCity, value, onChange, t, errors, showLocate }: { country: DeliveryCountry; mapCity?: string | null; value: AddressDraft; onChange: (v: AddressDraft) => void; t: TFunction; errors?: Record<string, string>; showLocate?: boolean }) {
  const form = ADDRESS_FORMS[country]
  const set = (name: string, v: string) => onChange({ ...value, fields: { ...value.fields, [name]: v } })
  return (
    <div className="space-y-3">
      {form.fields.map((f) => {
        const id = `addr-${f.name}`
        const label = t(`addr.f.${f.name}` as MessageKey) + (f.required ? " *" : "")
        return (
          <div key={f.name} className="space-y-1">
            <label htmlFor={id} className="text-sm font-medium">{label}</label>
            {f.options ? (
              <select id={id} value={value.fields[f.name] ?? ""} onChange={(e) => set(f.name, e.target.value)} className="h-10 w-full rounded-lg border border-line-200 bg-white px-2 text-sm">
                <option value="" />
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <Input id={id} value={value.fields[f.name] ?? ""} maxLength={f.maxLength} inputMode={f.inputMode} onChange={(e) => set(f.name, e.target.value)} />
            )}
            {errors?.[f.name] && <p className="text-xs text-red-600">{errors[f.name]}</p>}
          </div>
        )
      })}
      {form.pin !== "none" && (
        <div className="space-y-1">
          <p className="text-sm font-medium">{t("rcp.pin.title")}</p>
          <p className="text-xs text-ink-600">{form.pin === "required" ? t("rcp.pin.required") : t("rcp.pin.recommended")} {t("rcp.pin.hint")} {t("rcp.pin.drag")}</p>
          <PinPicker country={country} city={mapCity ?? value.fields.city ?? value.fields.emirate ?? value.fields.province ?? null} value={value.pin} onChange={(pin) => onChange({ ...value, pin })} label={t("rcp.pin.title")} showLocate={showLocate} locateLabel={t("rcp.pin.locate")} locatingLabel={t("rcp.pin.locating")} locateFailedLabel={t("rcp.pin.locateFailed")} />
        </div>
      )}
    </div>
  )
}

export const pinPayload = (pin: Pin) => (pin ? { lat: pin.lat, lng: pin.lng, ...(pin.accuracyM ? { pinAccuracyM: pin.accuracyM } : {}) } : {})
