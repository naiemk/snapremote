"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import type { AccountProfile, RecipientDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Badge, Button } from "@snapremote/ui"
import { api, type OrderSummary } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { cityName, sep } from "../../lib/cart-store"
import { AuthGate } from "./auth-gate"

type Hub = {
  profile: AccountProfile | null
  recipients: RecipientDto[]
  last: { order: OrderSummary; items: number | null } | null
}

/** Account home: greeting, family (recipients), last order, then compact tiles. Auth is delegated to AuthGate. */
export function FamilyHub({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Body locale={locale} /></AuthGate>
}

const TILES: { href: string; icon: string; key: MessageKey; testId: string }[] = [
  { href: "/account/subscriptions", icon: "🔁", key: "buy.subs.title", testId: "tile-subscriptions" },
  { href: "/orders", icon: "🧾", key: "shop.acct.tile.orders", testId: "tile-orders" },
  { href: "/account/addresses", icon: "📍", key: "shop.acct.tile.addresses", testId: "tile-addresses" },
  { href: "/account/wallet", icon: "👛", key: "buy.wallet.link", testId: "tile-wallet" },
  { href: "/account/issues", icon: "💬", key: "shop.acct.tile.support", testId: "tile-support" },
]
const MORE: { href: string; key: MessageKey }[] = [
  { href: "/account/notifications", key: "buy.prefs.link" },
  { href: "/account/reviews", key: "buy.reviews.link" },
  { href: "/account/referral", key: "buy.referral.link" },
  { href: "/account/settings", key: "buy.acct.link" },
]

function cityOf(r: RecipientDto, locale: Locale): string {
  const a = r.addresses[0]
  return a?.fields.city ? cityName(a.countryCode, a.fields.city, locale) : ""
}

function Body({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [hub, setHub] = useState<Hub | null>(null)
  useEffect(() => {
    let live = true
    ;(async () => {
      const [profile, rec, orders] = await Promise.all([
        api.getAccount().catch(() => null),
        api.listRecipients().catch(() => ({ recipients: [] as RecipientDto[], unavailableCount: 0 })),
        api.listOrders().catch(() => ({ orders: [] as OrderSummary[] })),
      ])
      const placed = orders.orders.filter((o) => o.state !== "draft").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      let last: Hub["last"] = null
      if (placed) {
        const items = await api.getOrder(placed.id).then((o) => o.deliveries.reduce((n, d) => n + d.items.reduce((m, i) => m + i.qty, 0), 0), () => null)
        last = { order: placed, items }
      }
      if (live) setHub({ profile, recipients: rec.recipients, last })
    })()
    return () => { live = false }
  }, [])
  if (!hub) return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  const name = hub.profile?.name?.trim()
  return (
    <div className="space-y-6" data-testid="family-hub">
      <section className="rounded-3xl bg-gradient-to-br from-brand-600 to-brand-700 p-5 text-white">
        <h1 className="text-2xl font-bold">{name ? t("shop.acct.greeting", { name }) : t("shop.acct.greetingNoName")}</h1>
        <p className="mt-1 text-sm text-white/90">{t("shop.acct.greetingSub")}</p>
      </section>

      <section className="space-y-3" data-testid="hub-family">
        <h2 className="text-lg font-semibold">{t("shop.acct.family")}</h2>
        {hub.recipients.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line-200 bg-white p-5 text-center">
            <p className="text-sm text-ink-600">{t("shop.acct.noRecipients")}</p>
            <Button asChild className="mt-3 h-11"><Link href="/recipients/new">{t("rcp.add")}</Link></Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
            {hub.recipients.map((r) => (
              <div key={r.id} className="flex flex-col gap-3 rounded-2xl border border-line-200 bg-white p-4" data-testid="hub-recipient">
                <Link href={`/recipients/${r.id}`} className="flex items-center gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-saffron-50 text-lg font-semibold text-brand-700" aria-hidden>{[...r.name][0]}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.name}</span>
                    <span className="block truncate text-xs text-ink-600">{[cityOf(r, locale), t(`country.${r.countryCode}` as MessageKey)].filter(Boolean).join(sep(locale))}</span>
                  </span>
                </Link>
                <Button asChild variant="outline" className="h-10"><Link href="/packages">{t("shop.acct.shopFor", { name: r.name.split(" ")[0] ?? r.name })}</Link></Button>
              </div>
            ))}
            <Link href="/recipients/new" className="flex min-h-24 items-center justify-center rounded-2xl border border-dashed border-line-200 text-sm font-medium text-brand-700 hover:bg-brand-50">+ {t("rcp.add")}</Link>
          </div>
        )}
      </section>

      <section className="space-y-3" data-testid="hub-last-order">
        <h2 className="text-lg font-semibold">{t("shop.acct.lastOrder")}</h2>
        {hub.last ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-200 bg-white p-4">
            <div className="min-w-0">
              <p className="truncate font-medium" dir="ltr">{t("buy.orders.ref", { ref: hub.last.order.ref })}</p>
              <p className="text-xs text-ink-600">
                {hub.last.items !== null && <>{t("shop.acct.itemsCount", { n: hub.last.items })} · </>}
                {formatMinor(hub.last.order.totalMinor, hub.last.order.currency, locale)}
              </p>
            </div>
            <Badge variant="outline">{t(`buy.state.order.${hub.last.order.state}` as MessageKey)}</Badge>
            <Button asChild variant="outline" className="h-10 w-full min-[480px]:w-auto"><Link href={`/orders/${hub.last.order.id}`}>{t("shop.acct.viewOrder")}</Link></Button>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-line-200 bg-white p-5 text-center">
            <p className="text-sm text-ink-600">{t("shop.acct.noOrders")}</p>
            <Button asChild className="mt-3 h-11"><Link href="/packages">{t("shop.acct.startShopping")}</Link></Button>
          </div>
        )}
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {TILES.map((x) => (
          <Link key={x.href} href={x.href} data-testid={x.testId} className="flex flex-col items-start gap-2 rounded-2xl border border-line-200 bg-white p-4 transition hover:shadow-md">
            <span className="text-2xl" aria-hidden>{x.icon}</span>
            <span className="text-sm font-medium">{t(x.key)}</span>
          </Link>
        ))}
      </section>

      <nav className="flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-label={t("shop.acct.more")}>
        {MORE.map((x) => <Link key={x.href} href={x.href} className="font-medium text-brand-700 underline">{t(x.key)}</Link>)}
      </nav>
    </div>
  )
}
