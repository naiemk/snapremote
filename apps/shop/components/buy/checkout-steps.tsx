"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState, type ReactNode } from "react"
import type { CartDto, RecipientDto, ServiceCheck } from "@snapremote/schemas"
import { createT, formatDate, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"
import { errorMessage } from "../../lib/errors"
import { placeOf, selectAddress, sep } from "../../lib/cart-store"
import { AuthGate } from "./auth-gate"
import { errorText, field } from "./styles"

const DETAILS_KEY = "sr-checkout-details"
export type Details = { name: string; email: string; phone: string }
export const loadDetails = (): Details => {
  try { return { name: "", email: "", phone: "", ...(JSON.parse(sessionStorage.getItem(DETAILS_KEY) ?? "{}") as Partial<Details>) } } catch { return { name: "", email: "", phone: "" } }
}
export const saveDetails = (d: Details) => { try { sessionStorage.setItem(DETAILS_KEY, JSON.stringify(d)) } catch { /* private mode */ } }
export const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim())

const STEPS = ["details", "delivery", "slot", "review"] as const
const HREFS = { details: "/checkout", delivery: "/checkout/delivery", slot: "/checkout/slot", review: "/checkout/review" }

/** Step header: "Step 2 of 4" plus the step name, one full page per step. */
export function StepHeader({ locale, step }: { locale: Locale; step: (typeof STEPS)[number] }) {
  const t = createT(locale)
  const n = STEPS.indexOf(step) + 1
  return (
    <nav aria-label={t("shop.co.stepOf", { n, total: STEPS.length })} className="space-y-1" data-testid="checkout-steps">
      <div className="flex gap-1" aria-hidden>
        {STEPS.map((s, i) => <span key={s} className={`h-1.5 flex-1 rounded-full ${i < n ? "bg-brand-600" : "bg-surface-100"}`} />)}
      </div>
      <p className="text-xs text-ink-600">{t("shop.co.stepOf", { n, total: STEPS.length })}</p>
      <h2 className="text-lg font-semibold" data-testid="step-title">{t(`shop.co.step.${step}` as MessageKey)}</h2>
    </nav>
  )
}

/** Checkout pages need a session (a guest one is started silently). */
export function CheckoutGate({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <AuthGate locale={locale} guest="create">{children}</AuthGate>
}

function useCart() {
  const [cart, setCart] = useState<CartDto | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => { api.getCart().then(setCart, () => setErr(true)) }, [])
  return { cart, setCart, err }
}

const hasItems = (c: CartDto | null) => !!c && c.deliveries.some((d) => d.items.length > 0 || d.package)

function EmptyBasket({ locale }: { locale: Locale }) {
  const t = createT(locale)
  return (
    <div className="space-y-3">
      <p className="text-sm">{t("shop.co.emptyCart")}</p>
      <Button asChild className="h-11"><Link href="/cart">{t("nav.cart")}</Link></Button>
    </div>
  )
}

// ---- step 1: your details ----------------------------------------------------------------------------

export function DetailsStep({ locale }: { locale: Locale }) {
  const [signin, setSignin] = useState(false)
  if (signin) {
    // The plain gate treats a guest session as signed out; verifying the code links the guest's cart and addresses server-side.
    return (
      <div className="space-y-3">
        <button type="button" className="text-sm underline" onClick={() => setSignin(false)} data-testid="guest-back">{createT(locale)("buy.guest.back")}</button>
        <AuthGate locale={locale}><Details locale={locale} onSignIn={() => setSignin(true)} /></AuthGate>
      </div>
    )
  }
  return <CheckoutGate locale={locale}><Details locale={locale} onSignIn={() => setSignin(true)} /></CheckoutGate>
}

function Details({ locale, onSignIn }: { locale: Locale; onSignIn: () => void }) {
  const t = createT(locale)
  const router = useRouter()
  const { cart, err } = useCart()
  const [d, setD] = useState<Details>({ name: "", email: "", phone: "" })
  const [user, setUser] = useState<{ email: string; guest: boolean } | null>(null)
  useEffect(() => {
    const saved = loadDetails()
    api.session().then((s) => {
      const u = s?.user as ({ name?: string | null; email: string; isAnonymous?: boolean | null }) | undefined
      const guest = !u || Boolean(u.isAnonymous)
      setUser({ email: u?.email ?? "", guest })
      setD({ ...saved, ...(guest ? {} : { name: saved.name || u?.name || "", email: u?.email ?? saved.email }) })
    }, () => { setUser({ email: "", guest: true }); setD(saved) })
  }, [])
  if (!user || (!cart && !err)) return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (cart && !hasItems(cart)) return <EmptyBasket locale={locale} />
  const blocked = user.guest && (!emailOk(d.email) || d.name.trim().length < 2)
  return (
    <div className="space-y-4" data-testid="checkout">
      <StepHeader locale={locale} step="details" />
      <Card>
        <CardContent className="space-y-3 py-4" data-testid="guest-box">
          <p className="text-sm text-ink-600">{t("shop.co.details.hint")}</p>
          {!user.guest && <p className="text-sm font-medium" data-testid="signed-in-as">{t("shop.co.signedInAs", { email: user.email })}</p>}
          <label className="block text-sm">
            {t("buy.guest.name")}
            <input className={`${field} mt-1`} type="text" autoComplete="name" required minLength={2} maxLength={100} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} data-testid="buyer-name" />
          </label>
          {user.guest && (
            <label className="block text-sm">
              {t("buy.guest.email")}
              <input className={`${field} mt-1`} type="email" inputMode="email" autoComplete="email" required value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} dir="ltr" data-testid="receipt-email" />
            </label>
          )}
          <label className="block text-sm">
            {t("shop.co.phone")}
            <input className={`${field} mt-1`} type="tel" inputMode="tel" autoComplete="tel" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} dir="ltr" data-testid="buyer-phone" />
          </label>
          {user.guest && d.email !== "" && !emailOk(d.email) && <p className={errorText} role="alert">{t("buy.guest.emailInvalid")}</p>}
          {user.guest && (
            <p className="text-xs text-ink-600">{t("buy.guest.haveAccount")} <button type="button" className="underline" onClick={onSignIn} data-testid="guest-signin">{t("buy.guest.signin")}</button></p>
          )}
        </CardContent>
      </Card>
      <Button className="h-12 w-full" disabled={blocked} onClick={() => { saveDetails({ ...d, name: d.name.trim(), email: d.email.trim().toLowerCase(), phone: d.phone.trim() }); router.push(HREFS.delivery) }} data-testid="step-continue">{t("shop.co.continue")}</Button>
      <Link href="/cart" className="block text-center text-sm underline">{t("shop.co.back")}</Link>
    </div>
  )
}

// ---- step 2: delivery address -------------------------------------------------------------------------

const streetOf = (f: Record<string, string>) => [f.street ?? f.mainStreet, f.unit ?? f.apartment ?? f.plaque ?? f.buildingNo].filter(Boolean).join(" ")

export function DeliveryStep({ locale }: { locale: Locale }) {
  return <CheckoutGate locale={locale}><Delivery locale={locale} /></CheckoutGate>
}

function Delivery({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const router = useRouter()
  const { cart, err: cartErr } = useCart()
  const [recipients, setRecipients] = useState<RecipientDto[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { api.listRecipients().then((r) => setRecipients(r.recipients), () => setRecipients([])) }, [])
  const country = cart?.countryCode ?? null
  const cards = (recipients ?? []).flatMap((r) => r.addresses.filter((a) => !country || a.countryCode === country).map((a) => ({ r, a })))
  useEffect(() => {
    if (!cart || !recipients || selected) return
    const q = new URLSearchParams(location.search).get("address")
    const pref = [q, cart.deliveries[0]?.addressId, localStorage.getItem("sr-address")].find((id) => id && cards.some((c) => c.a.id === id))
    setSelected(pref ?? cards[0]?.a.id ?? null)
  }, [cart, recipients])

  async function remove(id: string) {
    if (!confirm(t("shop.co.delivery.deleteConfirm"))) return
    try {
      await api.deleteAddress(id)
      setRecipients((await api.listRecipients()).recipients)
      if (selected === id) setSelected(null)
    } catch { setErr(t("shop.addr.error")) }
  }

  async function next() {
    const card = cards.find((c) => c.a.id === selected)
    if (!cart || !card) return
    setBusy(true); setErr(null)
    try {
      for (const d of cart.deliveries) await api.updateDelivery(d.id, { recipientId: card.r.id, addressId: card.a.id })
      selectAddress(card.a.id)
      router.push(HREFS.slot)
    } catch (e) {
      setErr(e instanceof ApiFail && e.code === "country_mismatch" ? t("shop.co.mismatch") : errorMessage(e, locale, "buy.co.error"))
    } finally { setBusy(false) }
  }

  if ((!cart && !cartErr) || !recipients) return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (cart && !hasItems(cart)) return <EmptyBasket locale={locale} />
  const ret = encodeURIComponent(HREFS.delivery)
  return (
    <div className="space-y-4" data-testid="checkout-delivery">
      <StepHeader locale={locale} step="delivery" />
      <p className="text-sm font-medium">{t("shop.co.delivery.title")}</p>
      {cards.length === 0 && <p className="text-sm text-ink-600">{t("shop.co.delivery.empty")}</p>}
      <ul className="space-y-2">
        {cards.map(({ r, a }) => (
          <li key={a.id}>
            <Card className={a.id === selected ? "border-brand-600 ring-2 ring-brand-600/30" : ""}>
              <CardContent className="space-y-2 py-3" data-testid="address-card">
                <button type="button" className="block w-full text-start" onClick={() => setSelected(a.id)} aria-pressed={a.id === selected} data-testid="address-select">
                  <span className="block font-semibold">{r.name}</span>
                  <span className="block text-sm text-ink-600">{[placeOf(a, locale), streetOf(a.fields)].filter(Boolean).join(sep(locale))}</span>
                  {a.id === selected && <span className="mt-1 block text-xs font-medium text-brand-700">{t("shop.addr.selected")}</span>}
                </button>
                <div className="flex gap-4 text-sm">
                  <Link href={`/recipients/${r.id}`} className="underline" data-testid="address-edit">{t("shop.co.delivery.edit")}</Link>
                  <button type="button" className="text-red-700 underline" onClick={() => void remove(a.id)} data-testid="address-delete">{t("shop.co.delivery.delete")}</button>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
      <Button asChild variant="outline" className="h-11 w-full"><Link href={`/checkout/address/new?return=${ret}`} data-testid="address-add">{t("shop.co.delivery.add")}</Link></Button>
      {err && <p className={errorText} role="alert">{err}</p>}
      <Button className="h-12 w-full" disabled={!selected || busy} onClick={() => void next()} data-testid="step-continue">{t("shop.co.continue")}</Button>
      <Link href={HREFS.details} className="block text-center text-sm underline">{t("shop.co.back")}</Link>
    </div>
  )
}

// ---- step 3: delivery day and window -------------------------------------------------------------------

export function SlotStep({ locale }: { locale: Locale }) {
  return <CheckoutGate locale={locale}><Slot locale={locale} /></CheckoutGate>
}

function Slot({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const router = useRouter()
  const { cart, err: cartErr } = useCart()
  const [check, setCheck] = useState<ServiceCheck | null>(null)
  const [date, setDate] = useState("")
  const [windowId, setWindowId] = useState("")
  const [asap, setAsap] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const first = cart?.deliveries[0]
  const addressId = first?.addressId ?? null

  useEffect(() => {
    if (!cart) return
    if (!addressId) { router.replace(HREFS.delivery); return }
    api.serviceArea(addressId).then((s) => {
      setCheck(s)
      setAsap(first ? first.asap || !first.deliveryDate : true)
      setDate(first?.deliveryDate && s.orderableDates.includes(first.deliveryDate) ? first.deliveryDate : s.orderableDates[0] ?? "")
      setWindowId(s.deliveryWindows.find((w) => w.id === first?.windowId)?.id ?? s.deliveryWindows[0]?.id ?? "")
    }, () => setErr(t("buy.co.error")))
  }, [cart])

  async function next() {
    if (!cart || (!asap && !date)) return
    setBusy(true); setErr(null)
    try {
      for (const d of cart.deliveries) {
        await api.updateDelivery(d.id, asap ? { asap: true } : { asap: false, deliveryDate: date, ...(windowId ? { windowId } : {}) })
      }
      router.push(HREFS.review)
    } catch (e) { setErr(errorMessage(e, locale, "buy.co.error")) } finally { setBusy(false) }
  }

  if (!cart && !cartErr) return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (cart && !hasItems(cart)) return <EmptyBasket locale={locale} />
  const fmt = (x: string) => formatDate(x, locale, { weekday: "short", day: "numeric", month: "short" })
  return (
    <div className="space-y-4" data-testid="checkout-slot">
      <StepHeader locale={locale} step="slot" />
      {check && (
        <Card>
          <CardContent className="space-y-3 py-4">
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="slot-mode" className="mt-1" checked={asap} onChange={() => setAsap(true)} data-testid="slot-asap" />
              <span><span className="font-medium">{t("shop.co.slot.asap")}</span><span className="block text-xs text-ink-600">{t("shop.co.slot.asapHint")}</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="slot-mode" className="mt-1" checked={!asap} onChange={() => setAsap(false)} data-testid="slot-pick" />
              <span className="font-medium">{t("shop.co.slot.pick")}</span>
            </label>
            {!asap && (<>
            <label className="block text-sm">
              {t("shop.co.slot.date")}
              <select className={`${field} mt-1`} value={date} onChange={(e) => setDate(e.target.value)} data-testid="delivery-date">
                {check.orderableDates.map((x) => <option key={x} value={x}>{fmt(x)}</option>)}
              </select>
            </label>
            {check.orderableDates.length === 0 && <p className="text-sm text-ink-600">{t("shop.co.slot.none")}</p>}
            {check.deliveryWindows.length > 0 && (
              <label className="block text-sm">
                {t("buy.cart.window")}
                <select className={`${field} mt-1`} value={windowId} onChange={(e) => setWindowId(e.target.value)} data-testid="delivery-window">
                  {check.deliveryWindows.map((w) => <option key={w.id} value={w.id}>{w.label} ({w.startsAt.slice(0, 5)}-{w.endsAt.slice(0, 5)})</option>)}
                </select>
                <span className="mt-1 block text-xs text-ink-600" data-testid="window-note">{t("buy.cart.windowNote")}</span>
              </label>
            )}
            </>)}
          </CardContent>
        </Card>
      )}
      {err && <p className={errorText} role="alert">{err}</p>}
      <Button className="h-12 w-full" disabled={(!asap && !date) || busy} onClick={() => void next()} data-testid="step-continue">{t("shop.co.continue")}</Button>
      <Link href={HREFS.delivery} className="block text-center text-sm underline">{t("shop.co.back")}</Link>
    </div>
  )
}
