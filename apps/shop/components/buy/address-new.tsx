"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { ADDRESS_FORMS, normalisePhone, type DeliveryCountry } from "@snapremote/schemas/addresses"
import type { CityDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { errorMessage } from "../../lib/errors"
import { selectAddress, refreshRecipients, useStore } from "../../lib/cart-store"
import { AddressFields, pinPayload, type AddressDraft } from "../recipients/address-fields"
import { AuthGate } from "./auth-gate"
import { errorText, field } from "./styles"

/** Only same-site relative paths: the page returns to wherever it was opened from (checkout, or the account). */
const PHONE_EG: Record<DeliveryCountry, string> = { US: "+1 415 555 2671", CA: "+1 604 555 0123", SE: "+46 70 123 45 67", AE: "+971 50 123 4567", TR: "+90 532 123 45 67", IR: "+98 912 123 4567" }

export const safeReturn = (r: string | null | undefined) => (r && r.startsWith("/") && !r.startsWith("//") ? r : "/checkout/delivery")

/** The basket's country wins, then the shop country (cookie/picker). Never the language. */
export function NewAddress({ locale, country }: { locale: Locale; country: DeliveryCountry }) {
  return <AuthGate locale={locale} guest="create"><Form locale={locale} shopCountry={country} /></AuthGate>
}

function Form({ locale, shopCountry }: { locale: Locale; shopCountry: DeliveryCountry }) {
  const t = createT(locale)
  const cartCountry = useStore((s) => s.cart?.countryCode ?? null)
  const storeCountry = useStore((s) => s.country)
  const isDelivery = (c: string | null): c is DeliveryCountry => !!c && c in ADDRESS_FORMS
  const country: DeliveryCountry = isDelivery(cartCountry) ? cartCountry : isDelivery(storeCountry) ? storeCountry : shopCountry
  const countryName = t(`country.${country}` as MessageKey)
  const router = useRouter()
  const [cities, setCities] = useState<CityDto[]>([])
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [draft, setDraft] = useState<AddressDraft>({ fields: {}, pin: null })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    // The recipient is the person in Iran, never the buyer: no prefill from the buyer's own details.
    setDraft({ fields: {}, pin: null })
  }, [country])

  const cityField = cities[0]?.field ?? "city"
  const cityOk = cities.some((c) => c.value === draft.fields[cityField])

  async function save() {
    if (!name.trim()) return setErr(t("shop.addr.nameRequired"))
    if (!cityOk) return setErr(t("shop.addr.cityRequired"))
    if (!phone.trim()) return setErr(t("rcp.phoneRequired"))
    const e164 = normalisePhone(phone, country)
    if (!e164) return setErr(t("rcp.phoneInvalid", { example: `\u2066${PHONE_EG[country]}\u2069` }))
    setBusy(true); setErr(null)
    try {
      await api.ensureGuest()
      const r = await api.createRecipient({ name: name.trim(), phone: e164, countryCode: country })
      const a = await api.createAddress(r.id, { countryCode: country, fields: draft.fields, ...pinPayload(draft.pin) })
      await refreshRecipients()
      selectAddress(a.id)
      const back = new URL(safeReturn(new URLSearchParams(location.search).get("return")), location.origin)
      back.searchParams.set("address", a.id)
      router.push(back.pathname + back.search)
    } catch (e) {
      setErr(errorMessage(e, locale, "shop.addr.error"))
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4" data-testid="address-new">
      <p className="text-sm"><span className="text-ink-600">{t("shop.addr.country")}</span> <strong data-testid="address-country">{countryName}</strong></p>
      <Card>
        <CardContent className="space-y-3 py-4">
          <label className="block text-sm font-medium">
            {t("shop.addr.recipient")}
            <input className={`${field} mt-1 font-normal`} value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} data-testid="addr-recipient" />
            <span className="mt-1 block text-xs font-normal text-ink-600" data-testid="addr-recipient-hint">{t("rcp.name.hint")}</span>
          </label>
          <label className="block text-sm font-medium">
            {t("shop.addr.phone")}
            <input className={`${field} mt-1 font-normal`} type="tel" inputMode="tel" dir="ltr" value={phone} autoComplete="off" required onChange={(e) => setPhone(e.target.value)} data-testid="addr-phone" />
            <span className="mt-1 block text-xs font-normal text-ink-600">{t("rcp.phone.hint")}</span>
          </label>
          <AddressFields country={country} locale={locale} value={draft} onChange={setDraft} t={t} showLocate onCities={setCities} />
        </CardContent>
      </Card>
      {err && <p className={errorText} role="alert">{err}</p>}
      <Button className="h-12 w-full" disabled={busy} onClick={() => void save()} data-testid="address-save">{busy ? "…" : t("shop.addr.save")}</Button>
    </div>
  )
}
