"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import type { RecipientDto } from "@snapremote/schemas"
import { createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { placeOf, refreshRecipients, sep } from "../../lib/cart-store"
import { AuthGate } from "./auth-gate"
import { errorText } from "./styles"

/** Account > Addresses: list and delete saved addresses. Guests have them too (a guest session is started silently). */
export function SavedAddresses({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale} guest="create"><List locale={locale} /></AuthGate>
}

function List({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [recipients, setRecipients] = useState<RecipientDto[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.listRecipients().then((r) => setRecipients(r.recipients), () => setRecipients([])) }, [])

  async function remove(id: string) {
    if (!confirm(t("shop.addr.deleteConfirm"))) return
    try {
      await api.deleteAddress(id)
      setRecipients((await api.listRecipients()).recipients)
      void refreshRecipients()
    } catch { setErr(t("shop.addr.error")) }
  }

  if (!recipients) return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  const cards = recipients.flatMap((r) => r.addresses.map((a) => ({ r, a })))
  return (
    <div className="space-y-3" data-testid="saved-addresses">
      {cards.length === 0 && <p className="text-sm text-ink-600" data-testid="addresses-empty">{t("shop.addr.empty")}</p>}
      <ul className="space-y-2">
        {cards.map(({ r, a }) => (
          <li key={a.id}>
            <Card>
              <CardContent className="space-y-2 py-3" data-testid="address-card">
                <span className="block font-semibold">{r.name}</span>
                <span className="block text-sm text-ink-600">{[t(`country.${a.countryCode}`), placeOf(a, locale)].filter(Boolean).join(sep(locale))}</span>
                <button type="button" className="text-sm text-red-700 underline" onClick={() => void remove(a.id)} data-testid="address-delete">{t("shop.addr.delete")}</button>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
      {err && <p className={errorText} role="alert">{err}</p>}
      <Button asChild variant="outline" className="h-11 w-full"><Link href="/checkout/address/new?return=/account/addresses" data-testid="address-add">{t("shop.addr.new")}</Link></Button>
    </div>
  )
}
