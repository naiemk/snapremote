"use client"

import { useEffect, useRef, useState } from "react"
import { ADDRESS_FORMS, type DeliveryCountry } from "@snapremote/schemas/addresses"
import type { CityDto } from "@snapremote/schemas"
import { Input } from "@snapremote/ui"
import type { Locale, MessageKey, TFunction } from "@snapremote/i18n"
import { api } from "../../lib/api"
import { CityPicker } from "./city-picker"
import { PinPicker, type Pin } from "./pin-picker"

export type AddressDraft = { fields: Record<string, string>; pin: Pin }

/** Fields the buyer types that locate the address, most specific first; geocoded (debounced) to move the map pin. */
const GEO_FIELDS: Partial<Record<DeliveryCountry, readonly string[]>> = { IR: ["mainStreet", "district"], AE: ["street", "building", "area"] }
/** Filled by picking the city (IR province follows the city), so not typed. */
const PICKED_FIELDS: Partial<Record<DeliveryCountry, readonly string[]>> = { IR: ["province"] }
const GEO_DEBOUNCE_MS = 800

/**
 * Country-specific address form, rendered from the same ADDRESS_FORMS the API validates with.
 * The city (AE emirate, TR province) is picked from the country's list, never typed; once it is picked the pin map opens
 * on that city, and typing the street/district (debounced) geocodes and moves the pin until the buyer places it by hand.
 */
export function AddressFields({ country, locale, value, onChange, t, errors, showLocate, onCities }: { country: DeliveryCountry; locale: Locale; value: AddressDraft; onChange: (v: AddressDraft) => void; t: TFunction; errors?: Record<string, string>; showLocate?: boolean; onCities?: (c: CityDto[]) => void }) {
  const form = ADDRESS_FORMS[country]
  const [cities, setCities] = useState<CityDto[]>([])
  const [finding, setFinding] = useState(false)
  const set = (name: string, v: string) => onChange({ ...value, fields: { ...value.fields, [name]: v } })
  const cityField = cities[0]?.field ?? (form.fields.some((f) => f.name === "city") ? "city" : form.fields.some((f) => f.name === "emirate") ? "emirate" : "province")
  const city = cities.find((c) => c.value === value.fields[cityField]) ?? null
  const live = useRef({ value, onChange })
  live.current = { value, onChange }
  // An existing pin (editing, confirm link) is never overwritten by geocoding.
  const manualPin = useRef(!!value.pin)

  useEffect(() => {
    let off = false
    api.listCities(country).then((r) => { if (!off) { setCities(r.cities); onCities?.(r.cities) } }, () => { if (!off) setCities([]) })
    return () => { off = true }
  }, [country])

  const geoFields = GEO_FIELDS[country]
  const q = geoFields ? geoFields.map((n) => (value.fields[n] ?? "").trim()).filter(Boolean).join(", ") : ""
  useEffect(() => {
    if (!city || q.length < 3 || manualPin.current) return
    let off = false
    const id = setTimeout(() => {
      setFinding(true)
      api.geoSearch(country, city.value, q).then(
        (r) => {
          if (off || manualPin.current || !r.point) return
          live.current.onChange({ ...live.current.value, pin: { lat: r.point.lat, lng: r.point.lng } })
        },
        () => undefined,
      ).finally(() => { if (!off) setFinding(false) })
    }, GEO_DEBOUNCE_MS)
    return () => { off = true; clearTimeout(id); setFinding(false) }
  }, [q, city?.value, country])

  function pickCity(c: CityDto) {
    manualPin.current = false
    onChange({ ...value, fields: { ...value.fields, ...c.fill, [c.field]: c.value } })
  }

  return (
    <div className="space-y-3">
      {cities.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium">{t(`addr.f.${cityField}` as MessageKey)} *</p>
          <CityPicker cities={cities} selected={city?.value ?? null} onPick={pickCity} locale={locale} t={t} />
          {errors?.[cityField] && <p className="text-xs text-red-600">{errors[cityField]}</p>}
        </div>
      )}
      {form.fields.map((f) => {
        if (cities.length > 0 && (f.name === cityField || PICKED_FIELDS[country]?.includes(f.name))) return null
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
          {!city && cities.length > 0 ? (
            <p className="text-xs text-ink-600" data-testid="pin-needs-city">{t("rcp.pin.pickCity")}</p>
          ) : (
            <>
              <p className="text-xs text-ink-600">{form.pin === "required" ? t("rcp.pin.required") : t("rcp.pin.recommended")} {t("rcp.pin.hint")} {t("rcp.pin.drag")}</p>
              {finding && <p className="text-xs text-ink-600" role="status">{t("rcp.pin.finding")}</p>}
              <PinPicker country={country} centre={city ? [city.lng, city.lat] : undefined} city={city?.value ?? null} value={value.pin} onChange={(pin) => { manualPin.current = true; onChange({ ...value, pin }) }} label={t("rcp.pin.title")} showLocate={showLocate} locateLabel={t("rcp.pin.locate")} locatingLabel={t("rcp.pin.locating")} locateFailedLabel={t("rcp.pin.locateFailed")} />
            </>
          )}
        </div>
      )}
    </div>
  )
}

export const pinPayload = (pin: Pin) => (pin ? { lat: pin.lat, lng: pin.lng, ...(pin.accuracyM ? { pinAccuracyM: pin.accuracyM } : {}) } : {})
