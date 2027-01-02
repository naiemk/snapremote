"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import type { RecipientDto, ServiceCheck } from "@snapremote/schemas"
import { ADDRESS_FORMS, normalisePhone, type DeliveryCountry } from "@snapremote/schemas/addresses"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent, Input } from "@snapremote/ui"
import { api } from "../../lib/api"
import { errorMessage } from "../../lib/errors"
import { COUNTRY_CODES } from "../../lib/countries"
import { AddressFields, pinPayload, type AddressDraft } from "./address-fields"

const emptyDraft: AddressDraft = { fields: {}, pin: null }

/** Example numbers shown as placeholders: the buyer sees the country code the delivery country expects. */
const PHONE_EXAMPLE: Record<DeliveryCountry, string> = {
  US: "+1 202 555 0123",
  CA: "+1 604 555 0123",
  SE: "+46 70 123 45 67",
  AE: "+971 50 123 4567",
  TR: "+90 532 123 45 67",
  IR: "+98 912 123 4567",
}
const FLAG: Record<DeliveryCountry, string> = { US: "\u{1F1FA}\u{1F1F8}", CA: "\u{1F1E8}\u{1F1E6}", SE: "\u{1F1F8}\u{1F1EA}", AE: "\u{1F1E6}\u{1F1EA}", TR: "\u{1F1F9}\u{1F1F7}", IR: "\u{1F1EE}\u{1F1F7}" }

/** Create (id undefined) or edit a recipient and its addresses. */
export function RecipientEdit({ locale, id, enabledCountries }: { locale: Locale; id?: string; enabledCountries: DeliveryCountry[] }) {
  const t = createT(locale)
  const router = useRouter()
  const [rec, setRec] = useState<RecipientDto | null>(null)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [phoneErr, setPhoneErr] = useState(false)
  const [country, setCountry] = useState<DeliveryCountry>(enabledCountries[0] ?? "US")
  const [draft, setDraft] = useState<AddressDraft>(emptyDraft)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [checks, setChecks] = useState<Record<string, ServiceCheck>>({})
  const [links, setLinks] = useState<Record<string, string>>({})

  const load = async () => {
    if (!id) return
    const r = await api.getRecipient(id)
    setRec(r)
    setName(r.name)
    setPhone(r.phone ?? "")
    setCountry(r.countryCode as DeliveryCountry)
    for (const a of r.addresses) api.serviceArea(a.id).then((c) => setChecks((p) => ({ ...p, [a.id]: c })), () => undefined)
  }
  useEffect(() => { load().catch(() => setMsg({ ok: false, text: t("rcp.error") })) }, [id])

  const fail = (e: unknown) => setMsg({ ok: false, text: errorMessage(e, locale, "rcp.error") })

  async function saveRecipient() {
    // E.164 check before the round trip, with a friendly localized message.
    if (!phone.trim() || !normalisePhone(phone, country)) {
      setPhoneErr(true)
      setMsg(null)
      return
    }
    setPhoneErr(false)
    try {
      if (id) {
        await api.updateRecipient(id, { name, phone: normalisePhone(phone, country)! })
        setMsg({ ok: true, text: t("rcp.saved") })
      } else {
        await api.ensureGuest()
        const r = await api.createRecipient({ name, phone: normalisePhone(phone, country)!, countryCode: country })
        router.replace(`/recipients/${r.id}`)
      }
    } catch (e) { fail(e) }
  }
  async function addAddress() {
    if (!id) return
    try {
      await api.createAddress(id, { countryCode: country, fields: draft.fields, ...pinPayload(draft.pin) })
      setDraft(emptyDraft)
      setMsg({ ok: true, text: t("rcp.saved") })
      await load()
    } catch (e) { fail(e) }
  }
  async function removeAddress(aid: string) {
    try { await api.deleteAddress(aid); await load() } catch (e) { fail(e) }
  }
  async function makeLink(aid: string) {
    try {
      const l = await api.confirmLink(aid)
      setLinks((p) => ({ ...p, [aid]: `${window.location.origin}/confirm/${l.token}` }))
    } catch (e) { fail(e) }
  }
  async function removeRecipient() {
    if (!id) return
    try { await api.deleteRecipient(id); router.replace("/recipients") } catch (e) { fail(e) }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="space-y-1">
            <label htmlFor="rcp-name" className="text-sm font-medium">{t("rcp.name")} *</label>
            <Input id="rcp-name" value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            <p className="text-xs text-ink-600">{t("rcp.name.hint")}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="rcp-phone" className="text-sm font-medium">{t("rcp.phone")} *</label>
            <Input id="rcp-phone" dir="ltr" inputMode="tel" autoComplete="tel" placeholder={PHONE_EXAMPLE[country]} aria-invalid={phoneErr} aria-describedby={phoneErr ? "rcp-phone-err" : undefined} className="h-11" value={phone} onChange={(e) => { setPhone(e.target.value); setPhoneErr(false) }} />
            <p className="text-xs text-ink-600">{t("rcp.phone.hint")}</p>
            {phoneErr && <p id="rcp-phone-err" role="alert" data-testid="phone-error" className="text-xs text-red-600">{phone.trim() ? t("rcp.phoneInvalid", { example: PHONE_EXAMPLE[country] }) : t("rcp.phoneRequired")}</p>}
          </div>
          <div className="space-y-1">
            <label htmlFor="rcp-country" className="text-sm font-medium">{t("rcp.country")}</label>
            <select id="rcp-country" disabled={!!id} value={country} onChange={(e) => setCountry(e.target.value as DeliveryCountry)} className="h-11 w-full rounded-lg border border-line-200 bg-white px-2 text-base" data-testid="country-select">
              {(id ? COUNTRY_CODES : enabledCountries).map((c) => <option key={c} value={c}>{FLAG[c]} {t(`country.${c}`)}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <Button onClick={saveRecipient} disabled={!name.trim()}>{t("rcp.save")}</Button>
            {id && <Button variant="outline" onClick={removeRecipient}>{t("rcp.delete")}</Button>}
          </div>
        </CardContent>
      </Card>

      {msg && <p role="status" className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-600"}>{msg.text}</p>}

      {id && rec && (
        <>
          {rec.addresses.map((a) => {
            const form = ADDRESS_FORMS[a.countryCode as DeliveryCountry]
            const c = checks[a.id]
            return (
              <Card key={a.id}>
                <CardContent className="space-y-2 py-4 text-sm">
                  <p className="font-medium">{t("rcp.address")}{a.confirmedAt ? ` (${t("rcp.confirmed")})` : ""}</p>
                  <p className="text-ink-600">{form.fields.map((f) => a.fields[f.name]).filter(Boolean).join(", ")}</p>
                  {c && <p className={c.served ? "text-green-700" : "text-amber-700"}>{c.served ? `${t("rcp.served")}: ${c.deliveryDays.filter((d) => d.active).map((d) => t(`weekday.${d.weekday}` as MessageKey)).join(", ")}` : t("rcp.notServed")}</p>}
                  {links[a.id] ? (
                    <div className="space-y-1">
                      <p className="text-xs text-ink-600">{t("rcp.confirmLinkHint")}</p>
                      <Input readOnly dir="ltr" value={links[a.id]} onFocus={(e) => e.currentTarget.select()} />
                    </div>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => makeLink(a.id)}>{t("rcp.confirmLink")}</Button>
                  )}{" "}
                  <Button variant="outline" size="sm" onClick={() => removeAddress(a.id)}>{t("rcp.delete")}</Button>
                </CardContent>
              </Card>
            )
          })}
          <Card>
            <CardContent className="space-y-3 py-4">
              <p className="font-medium">{t("rcp.addAddress")}</p>
              <AddressFields country={country} locale={locale} value={draft} onChange={setDraft} t={t} />
              <Button onClick={addAddress}>{t("rcp.save")}</Button>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
