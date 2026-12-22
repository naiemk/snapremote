"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import { nextDateFor, type CartDto, type RecipientDto, type ServiceCheck } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api, type DeliveryEdit, type SubRule } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { AuthGate } from "./auth-gate"
import { PolicyAccept, usePolicyAccept } from "./policy-accept"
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
  const [recipients, setRecipients] = useState<RecipientDto[]>([])
  const [checks, setChecks] = useState<Record<string, ServiceCheck>>({})
  const [err, setErr] = useState(false)
  const [noSession, setNoSession] = useState(false)

  const loadChecks = useCallback((c: CartDto, rs: RecipientDto[]) => {
    for (const d of c.deliveries) {
      if (!d.addressId) continue
      const id = d.addressId
      if (rs.some((r) => r.addresses.some((a) => a.id === id)))
        api.serviceArea(id).then((s) => setChecks((p) => ({ ...p, [id]: s })), () => undefined)
    }
  }, [])

  useEffect(() => {
    api.session().then((s) => !s?.user, () => false).then((none) => {
      if (none) return setNoSession(true)
      return Promise.all([api.getCart(), api.listRecipients()]).then(
      ([c, r]) => { setCart(c); setRecipients(r.recipients); loadChecks(c, r.recipients) },
      () => setErr(true),
      )
    })
  }, [loadChecks])

  async function run(fn: () => Promise<CartDto>) {
    setErr(false)
    try {
      const c = await fn()
      setCart(c)
      loadChecks(c, recipients)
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
  if (cart.deliveries.length === 0) return empty
  return (
    <div className="space-y-4" data-testid="cart">
      {err && <p className={errorText} role="alert">{t("buy.cart.error")}</p>}
      {cart.deliveries.map((d, i) => {
        const rec = recipients.find((r) => r.id === d.recipientId)
        const dates = d.addressId && checks[d.addressId] ? checks[d.addressId]!.orderableDates : []
        const dateOptions = d.deliveryDate && !dates.includes(d.deliveryDate) ? [d.deliveryDate, ...dates] : dates
        const windows = d.addressId && checks[d.addressId] ? checks[d.addressId]!.deliveryWindows : []
        const edit = (b: DeliveryEdit) => run(() => api.updateDelivery(d.id, b))
        // A window belongs to one service area: after a recipient/address change, re-pick from the new address.
        const editAddress = async (b: DeliveryEdit) => {
          const aid = b.addressId
          const w = aid ? (await api.serviceArea(aid).catch(() => null))?.deliveryWindows[0]?.id ?? null : null
          return edit({ ...b, windowId: w })
        }
        return (
          <Card key={d.id}>
            <CardContent className="space-y-3 py-4" data-testid="cart-delivery">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">{t("buy.cart.delivery", { n: i + 1 })}</h2>
                <button className="text-xs text-red-700 underline" onClick={() => run(() => api.removeDelivery(d.id))}>{t("buy.cart.removeDelivery")}</button>
              </div>
              <label className="block text-sm">
                {t("buy.cart.recipient")}
                <select className={field} value={d.recipientId ?? ""} onChange={(e) => {
                  const r = recipients.find((x) => x.id === e.target.value)
                  if (r?.addresses[0]) void editAddress({ recipientId: r.id, addressId: r.addresses[0].id })
                }}>
                  {recipients.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
              {rec && rec.addresses.length > 1 && (
                <label className="block text-sm">
                  {t("buy.cart.address")}
                  <select className={field} value={d.addressId ?? ""} onChange={(e) => void editAddress({ addressId: e.target.value })}>
                    {rec.addresses.map((a) => <option key={a.id} value={a.id}>{Object.values(a.fields).filter(Boolean).slice(0, 3).join(", ")}</option>)}
                  </select>
                </label>
              )}
              <label className="block text-sm">
                {t("buy.cart.date")}
                <select className={field} value={d.deliveryDate ?? ""} onChange={(e) => void edit({ deliveryDate: e.target.value })} data-testid="delivery-date">
                  {dateOptions.map((x) => <option key={x} value={x}>{new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${x}T00:00:00Z`))}</option>)}
                </select>
                {dateOptions.length === 0 && <span className="text-xs text-ink-600">{t("buy.cart.noDates")}</span>}
              </label>
              {windows.length > 0 && (
                <label className="block text-sm">
                  {t("buy.cart.window")}
                  <select className={field} value={d.windowId ?? ""} onChange={(e) => void edit({ windowId: e.target.value })} data-testid="delivery-window">
                    {!d.windowId && <option value="" disabled />}
                    {windows.map((w) => <option key={w.id} value={w.id}>{w.label} ({w.startsAt.slice(0, 5)}-{w.endsAt.slice(0, 5)})</option>)}
                  </select>
                <span className="mt-1 block text-xs text-ink-600" data-testid="window-note">{t("buy.cart.windowNote")}</span>
                </label>
              )}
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
                      <p className="truncate">{t("buy.cart.item", { sku: l.sku })}</p>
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
              <label className="block text-sm">
                {t("buy.sub.title")}
                <select className={field} value={d.substitutionRule} onChange={(e) => void edit({ substitutionRule: e.target.value as SubRule })}>
                  {SUB_RULES.map((r) => <option key={r} value={r}>{t(`buy.sub.${r}` as MessageKey)}</option>)}
                </select>
              </label>
              <SubscribeBox delivery={d} locale={locale} />
              <p className="text-end text-sm font-medium">{t("buy.cart.subtotal")}: {formatMinor(d.subtotalMinor, cart.currency, locale)}</p>
            </CardContent>
          </Card>
        )
      })}
      <div className="sticky bottom-16 flex items-center justify-between gap-3 rounded-2xl border border-line-200 bg-white p-3 shadow md:bottom-4">
        <div className="text-sm"><span className="text-ink-600">{t("buy.cart.subtotal")}</span> <strong>{formatMinor(cart.subtotalMinor, cart.currency, locale)}</strong></div>
        <Button asChild className="h-11"><Link href="/checkout" data-testid="go-checkout">{t("buy.cart.checkout")}</Link></Button>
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
const CADENCES: Cadence[] = ["weekly", "biweekly", "monthly"]

/** Turns one cart delivery into a recurring order; the basket stays in the cart for a one-off purchase. */
function SubscribeBox({ delivery: d, locale }: { delivery: CartDto["deliveries"][number]; locale: Locale }) {
  const t = createT(locale)
  const [cadence, setCadence] = useState<Cadence>("weekly")
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle")
  const pa = usePolicyAccept()
  // One key per subscribe intent: a retry after a network error replays instead of creating a second subscription.
  const key = useRef<string | null>(null)
  // A different cadence or date is a different subscription: it must not replay the earlier key.
  useEffect(() => { key.current = null }, [cadence, d.deliveryDate])
  const ready = !!(d.recipientId && d.addressId && d.deliveryDate && d.items.length > 0)
  if (!ready) return null
  async function go() {
    setState("busy")
    try {
      if (pa.groups.length > 0) {
        try { await pa.accept() } catch { setState("error"); return }
      }
      await api.createSubscription({
        recipientId: d.recipientId!, addressId: d.addressId!, windowId: d.windowId ?? undefined, cadence, firstDeliveryDate: nextDateFor(cadence, d.deliveryDate!),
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
      {state !== "done" && <PolicyAccept locale={locale} state={pa} busy={state === "busy"} card={false} />}
      {state === "done" && <p className="text-brand-700" data-testid="subscribe-done">{t("buy.subs.done")} <Link className="underline" href="/account/subscriptions">{t("buy.subs.manage")}</Link></p>}
      {state === "error" && <p className="text-red-700" role="alert">{t("buy.subs.error")}</p>}
    </div>
  )
}
