"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Badge, Card, CardContent } from "@snapremote/ui"
import { api, type OrderSummary } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { AuthGate } from "./auth-gate"
import { errorText } from "./styles"

export function OrdersList({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale} guest="accept"><List locale={locale} /></AuthGate>
}

function List({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [orders, setOrders] = useState<OrderSummary[] | null>(null)
  const [err, setErr] = useState(false)
  const [guest, setGuest] = useState(false)
  useEffect(() => { api.session().then((s) => setGuest(Boolean(s?.user?.isAnonymous)), () => {}) }, [])
  useEffect(() => { api.listOrders().then((r) => setOrders(r.orders.filter((o) => o.state !== "draft")), () => setErr(true)) }, [])
  if (err) return <p className={errorText}>{t("buy.orders.error")}</p>
  if (!orders) return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  const banner = guest && (
    <Card className="border-amber-300 bg-amber-50" data-testid="guest-banner">
      <CardContent className="space-y-2 py-4">
        <p className="font-medium">{t("buy.guest.bannerTitle")}</p>
        <p className="text-sm text-ink-600">{t("buy.guest.bannerBody")}</p>
        <Link href="/account" className="inline-block text-sm font-medium underline">{t("buy.guest.bannerCta")}</Link>
      </CardContent>
    </Card>
  )
  if (orders.length === 0) return <div className="space-y-3">{banner}<p className="text-sm text-ink-600">{t("shop.orders.empty")}</p></div>
  return (
    <div className="space-y-3" data-testid="orders">
      {banner}
      {orders.map((o) => (
        <Link key={o.id} href={`/orders/${o.id}`} className="block">
          <Card>
            <CardContent className="flex items-center justify-between gap-3 py-4">
              <div className="min-w-0">
                <p className="truncate font-medium" dir="ltr">{t("buy.orders.ref", { ref: o.ref })}</p>
                <p className="text-xs text-ink-600">{t("buy.orders.total", { amount: formatMinor(o.totalMinor, o.currency, locale) })}</p>
                {o.complianceHold && <p className="mt-1 text-xs text-ink-600" data-testid="compliance-hold">{t("compliance.hold.short")}</p>}
              </div>
              <Badge variant="outline">{t(`buy.state.order.${o.state}` as MessageKey)}</Badge>
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  )
}
