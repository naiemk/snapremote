"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { nextDateFor, type CartDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api, type DeliveryEdit, type SubRule } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { AuthGate } from "./auth-gate"
import { PolicyAccept, usePolicyAccept, type PolicyAcceptState } from "./policy-accept"
import { errorText, field } from "./styles"

export const SUB_RULES: SubRule[] = ["best_match", "contact_me", "refund"]

export function CartView({ locale }: { locale: Locale }) {
  return (
    <AuthGate locale={locale} guest="lazy">
      <Cart locale={locale} />
    </AuthGate>
  )
}

function Cart({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [cart, setCart] = useState<CartDto | null>(null)
  const [err, setErr] = useState(false)
  const [noSession, setNoSession] = useState(false)

  useEffect(() => {
    api.session().then((s) => !s?.user, () => false).then((none) => {
      if (none) return setNoSession(true)
      return api.getCart().then(setCart, () => setErr(true))
    })
  }, [])

  async function run(fn: () => Promise<CartDto>) {
    setErr(false)
    try {
      setCart(await fn())
    } catch (e) {
      setErr(true)
      if (e instanceof ApiFail && e.status === 401) location.reload()
    }
  }

  const empty = (
    <div className="space-y-3">
      <p className="text-sm font-medium">{t("shop.cart.empty")}</p>
      <p className="text-sm text-ink-600">{t("shop.cart.emptyHint")}</p>
      <Button asChild className="h-11"><Link href="/">{t("buy.cart.browse")}</Link></Button>
    </div>
  )
  if (!cart) return noSession ? empty : err ? <p className={errorText}>{t("buy.cart.error")}</p> : <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (cart.deliveries.every((d) => d.items.length === 0 && !d.package)) return empty
  return (
    <div className="space-y-4" data-testid="cart">
      {err && <p className={errorText} role="alert">{t("buy.cart.error")}</p>}
      {cart.deliveries.map((d) => {
        const edit = (b: DeliveryEdit) => run(() => api.updateDelivery(d.id, b))
        return (
          <Card key={d.id}>
            <CardContent className="space-y-3 py-4" data-testid="cart-delivery">
              <GiftBox key={`${d.giftMessage ?? ""}|${d.giftCard ?? ""}|${d.hidePrices}`} delivery={d} t={t} onSave={edit} />
              {d.package && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-brand-50 p-3 text-sm" data-testid="cart-package">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{t("shop.pkg.inCart", { name: d.package.name[locale] ?? d.package.name.en ?? d.package.slug })}</p>
                    <p className="text-xs text-ink-600">{d.package.priceMinor === null ? t("buy.cart.noPrice") : formatMinor(d.package.priceMinor, cart.currency, locale)} · {t("shop.pkg.freeDelivery")}</p>
                  </div>
                  <button className="px-2 text-xs text-red-700 underline" onClick={() => run(() => api.removeCartPackage(d.id))}>{t("shop.pkg.remove")}</button>
                </div>
              )}
              <ul className="divide-y divide-line-200 text-sm">
                {d.items.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2 py-2" data-testid="cart-line">
                    <div className="min-w-0">
                      <p className="truncate">{lineName(l, locale)}</p>
                      <p className="text-xs text-ink-600">{l.unitPriceMinor === null ? t("buy.cart.noPrice") : formatMinor(l.lineTotalMinor ?? 0, cart.currency, locale)}</p>
                    </div>
                    <div className="flex items-center gap-1" role="group" aria-label={t("buy.cart.qty")}>
                      <Button variant="outline" className="size-11" aria-label="-" onClick={() => run(() => (l.qty > 1 ? api.updateItem(l.id, { qty: l.qty - 1 }) : api.removeItem(l.id)))}>-</Button>
                      <span className="w-6 text-center">{l.qty}</span>
                      <Button variant="outline" className="size-11" aria-label="+" disabled={l.qty >= 99} onClick={() => run(() => api.updateItem(l.id, { qty: l.qty + 1 }))}>+</Button>
                      <button className="px-2 text-xs text-red-700 underline" onClick={() => run(() => api.removeItem(l.id))}>{t("buy.cart.remove")}</button>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-end text-sm font-medium">{t("buy.cart.subtotal")}: {formatMinor(d.subtotalMinor, cart.currency, locale)}</p>
            </CardContent>
          </Card>
        )
      })}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom)+0.5rem)] flex items-center justify-between gap-3 rounded-2xl border border-line-200 bg-white p-3 shadow md:bottom-4">
        <div className="text-sm"><span className="text-ink-600">{t("buy.cart.subtotal")}</span> <strong>{formatMinor(cart.subtotalMinor, cart.currency, locale)}</strong></div>
        <Button asChild className="h-11"><Link href="/checkout" data-testid="go-checkout" data-track="checkout">{t("buy.cart.checkout")}</Link></Button>
      </div>
    </div>
  )
}

const GIFT_MAX = 300
const CARDS = ["classic", "floral", "minimal", "festive"] as const

/** Gift message (max 300), card design with a live preview (dir=auto, so FA renders RTL), and the hide-prices switch. */
function GiftBox({ delivery: d, t, onSave }: { delivery: CartDto["deliveries"][number]; t: ReturnType<typeof createT>; onSave: (b: DeliveryEdit) => void }) {
  const [v, setV] = useState(d.giftMessage ?? "")
  const card = d.giftCard ?? ""
  return (
    <div className="space-y-2 text-sm" data-testid="gift-box">
      <label className="block">
        {t("buy.cart.gift")}
        <textarea className={`${field} h-20 py-2`} maxLength={GIFT_MAX} value={v} data-testid="gift-message" onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== (d.giftMessage ?? "") && onSave({ giftMessage: v.trim() || null })} />
        <span className="block text-xs text-ink-600">{v.length}/{GIFT_MAX}</span>
      </label>
      <label className="block">
        {t("buy.cart.giftCard")}
        <select className={field} value={card} data-testid="gift-card" onChange={(e) => onSave({ giftCard: (e.target.value || null) as DeliveryEdit["giftCard"] })}>
          <option value="">{t("buy.cart.card.none")}</option>
          {CARDS.map((c) => <option key={c} value={c}>{t(`buy.cart.card.${c}` as MessageKey)}</option>)}
        </select>
      </label>
      {card && v.trim() && (
        <div className="rounded-xl border border-line-200 bg-brand-50 p-3" data-testid="gift-preview" aria-label={t("buy.cart.giftPreview")}>
          <p className="whitespace-pre-wrap break-words" dir="auto">{v.trim()}</p>
        </div>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={d.hidePrices} data-testid="gift-hide-prices" onChange={(e) => onSave({ hidePrices: e.target.checked })} />
        {t("buy.cart.hidePrices")}
      </label>
    </div>
  )
}

type Cadence = "weekly" | "biweekly" | "monthly"
/** Localized product name plus variant, falling back to the sku. */
export const lineName = (l: CartDto["deliveries"][number]["items"][number], locale: string) => {
  const p = l.productName[locale] ?? l.productName.en
  const v = l.variantName[locale] ?? l.variantName.en
  return p ? (v && v !== p ? `${p} · ${v}` : p) : l.sku
}

const CADENCES: Cadence[] = ["weekly", "biweekly", "monthly"]

/** Turns one cart delivery into a recurring order; the basket stays in the cart for a one-off purchase. */
export function SubscribeBox({ delivery: d, locale, policies }: { delivery: CartDto["deliveries"][number]; locale: Locale; /** A page that already shows the policy tick boxes passes its state, and this box shows none of its own. */ policies?: PolicyAcceptState }) {
  const t = createT(locale)
  const [cadence, setCadence] = useState<Cadence>("weekly")
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle")
  const own = usePolicyAccept({ auto: !policies })
  const pa = policies ?? own
  // One key per subscribe intent: a retry after a network error replays instead of creating a second subscription.
  const key = useRef<string | null>(null)
  // A different cadence or date is a different subscription: it must not replay the earlier key.
  // As soon as possible has no fixed date: the first orderable date of the address's service area stands in for it.
  const [asapDate, setAsapDate] = useState<string | null>(null)
  useEffect(() => {
    if (!d.asap || d.deliveryDate || !d.addressId) { setAsapDate(null); return }
    let live = true
    api.serviceArea(d.addressId).then((sc) => { if (live) setAsapDate(sc.orderableDates[0] ?? null) }).catch(() => { if (live) setAsapDate(null) })
    return () => { live = false }
  }, [d.asap, d.deliveryDate, d.addressId])
  const firstDate = d.deliveryDate ?? (d.asap ? asapDate : null)
  useEffect(() => { key.current = null }, [cadence, firstDate])
  const ready = !!(d.recipientId && d.addressId && firstDate && d.items.length > 0)
  if (!ready) return null
  async function go() {
    setState("busy")
    try {
      if (pa.groups.length > 0) {
        try { await pa.accept() } catch { setState("error"); return }
      }
      await api.createSubscription({
        recipientId: d.recipientId!, addressId: d.addressId!, windowId: d.windowId ?? undefined, cadence, firstDeliveryDate: nextDateFor(cadence, firstDate!),
        items: d.items.map((l) => ({ variantId: l.variantId, qty: l.qty })), giftMessage: d.giftMessage ?? undefined, substitutionRule: d.substitutionRule,
      }, (key.current ??= crypto.randomUUID()))
      key.current = null
      setState("done")
    } catch (e) {
      // Policies changed under us (or were never loaded): show the accept boxes, then the buyer taps again.
      if (e instanceof ApiFail && (e.code === "policies_required" || e.code === "attestation_required")) { await pa.reload(); setState("idle"); return }
      setState("error")
    }
  }
  return (
    <div className="space-y-2 rounded-lg bg-surface-100 p-3 text-sm" data-testid="subscribe-box">
      <p className="font-medium">{t("buy.subs.repeat")}</p>
      <div className="flex items-center gap-2">
        <select className={field} value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)} aria-label={t("buy.subs.cadence")} data-testid="subscribe-cadence">
          {CADENCES.map((c) => <option key={c} value={c}>{t(`buy.subs.cadence.${c}` as MessageKey)}</option>)}
        </select>
        <Button variant="outline" className="h-11 shrink-0" disabled={state === "busy" || state === "done" || pa.needsAccept} onClick={() => void go()} data-testid="subscribe-btn">{t("buy.subs.subscribe")}</Button>
      </div>
      {!policies && state !== "done" && <PolicyAccept locale={locale} state={pa} busy={state === "busy"} card={false} />}
      {state === "done" && <p className="text-brand-700" data-testid="subscribe-done">{t("buy.subs.done")} <Link className="underline" href="/account/subscriptions">{t("buy.subs.manage")}</Link></p>}
      {state === "error" && <p className="text-red-700" role="alert">{t("buy.subs.error")}</p>}
    </div>
  )
}
