"use client"

import { useSyncExternalStore } from "react"
import type { CartDto, RecipientDto } from "@snapremote/schemas"
import { citiesFor } from "@snapremote/schemas/cities"
import { ADDRESS_FORMS, type DeliveryCountry } from "@snapremote/schemas/addresses"
import { ApiFail, api } from "./api"

/**
 * Client-side buyer state for the storefront: the cart, the saved recipients, the preferred "deliver to" address
 * and the delivery-day preference. One tap on a product's "+" runs `addVariant`: it only adds (a guest session starts
 * silently on the first cart write); recipient, address and date are asked at checkout.
 */
export type SlotPref = { mode: "next" | "day"; date: string | null }
export type NoticeCode = "error" | "mismatch" | "rebased" | "rate_limited"
type State = {
  booted: boolean
  cart: CartDto | null
  recipients: RecipientDto[] | null
  /** Preferred saved address (header shortcut); preselected at checkout. Never blocks adding. */
  addressId: string | null
  /** The shop country (cookie), set by CartBoot: the cart is priced from it until an address is chosen. */
  country: string | null
  /** The buyer region (cookie or IP default), sent with the cart so per-region product hiding applies at checkout. */
  region: string | null
  pref: SlotPref
  busy: string[]
  notice: NoticeCode | null
  signedIn: boolean | null
  anonymous: boolean
}

const ADDRESS_KEY = "sr-address"
const PREF_KEY = "sr-slot-pref"
const initial: State = { booted: false, cart: null, recipients: null, addressId: null, country: null, region: null, pref: { mode: "next", date: null }, busy: [], notice: null, signedIn: null, anonymous: false }

let state = initial
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const useStore = <T,>(sel: (s: State) => T): T => useSyncExternalStore(subscribe, () => sel(state), () => sel(initial))

/** Current notice code (non-React read, for event tracking). */
export const currentNotice = () => state.notice

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode: preference is optional */ } },
}

const cityNames = new Map<string, Record<string, string>>()
const loaded = new Set<string>()
/** A stored (English) city value in the reader's language, when the city list has it. */
export function cityName(country: string | undefined, value: string, locale?: string): string {
  if (!locale || locale === "en" || !country || !(country in ADDRESS_FORMS)) return value
  if (!loaded.has(country)) {
    for (const c of citiesFor(country as DeliveryCountry)) cityNames.set(`${country}:${c.value}`, c.name)
    loaded.add(country)
  }
  return cityNames.get(`${country}:${value}`)?.[locale] ?? value
}

/** Where a saved address is, for labels; localized when a locale is given. */
export const placeOf = (a: { countryCode?: string; fields: Record<string, string> } | undefined, locale?: string) => {
  const f = a?.fields ?? {}
  const v = f.city ?? f.emirate ?? f.province ?? f.town ?? f.locality ?? ""
  return v ? cityName(a?.countryCode, v, locale) : ""
}

/** List separator for address lines: Persian uses the Arabic comma. */
export const sep = (locale?: string) => (locale === "fa" ? "، " : ", ")

export function bootStore() {
  if (state.booted) return
  set({ booted: true })
  const addressId = ls.get(ADDRESS_KEY)
  let pref = state.pref
  try { const p = JSON.parse(ls.get(PREF_KEY) ?? "null") as SlotPref | null; if (p && (p.mode === "next" || p.mode === "day")) pref = p } catch { /* ignore */ }
  set({ addressId, pref })
  api.session().then(
    async (s) => {
      set({ signedIn: !!s?.user, anonymous: !!s?.user?.isAnonymous })
      if (!s?.user) return set({ recipients: [] })
      await Promise.all([refreshCart(), refreshRecipients()])
      if (state.cart?.id) await syncCart().catch(() => undefined)
    },
    () => set({ recipients: [], signedIn: false }),
  )
}

export const setShopRegion = (region: string | null) => {
  if (state.region === region) return
  set({ region })
  // A picker change re-scopes an existing basket right away (hiding is decided from the basket's region).
  if (state.booted && state.cart?.id) void syncCart().catch(() => undefined)
}
export const setShopCountry = (country: string | null) => { if (state.country !== country) set({ country }) }

export async function refreshCart() {
  try { set({ cart: await api.getCart() }) } catch { /* no cart yet */ }
}

export async function refreshRecipients(): Promise<RecipientDto[]> {
  const recipients = await api.listRecipients().then((d) => d.recipients, () => [] as RecipientDto[])
  const all = recipients.flatMap((r) => r.addresses.map((a) => a.id))
  set({ recipients, addressId: state.addressId && all.includes(state.addressId) ? state.addressId : null })
  return recipients
}

/** Remember the preferred saved address (header shortcut); checkout preselects it. */
export function selectAddress(id: string | null) {
  if (id) ls.set(ADDRESS_KEY, id)
  set({ addressId: id })
}

export const clearNotice = () => set({ notice: null })

export function setPref(pref: SlotPref) {
  ls.set(PREF_KEY, JSON.stringify(pref))
  set({ pref })
}

const fail = (code: NoticeCode) => set({ notice: code })

/** The cart item for a variant (a basket has one delivery in the shop UI; the API allows more). */
export function findItem(cart: CartDto | null, variantId: string) {
  if (!cart) return null
  for (const d of cart.deliveries) { const it = d.items.find((i) => i.variantId === variantId); if (it) return it }
  return null
}
export const cartCount = (cart: CartDto | null) => cart?.deliveries.reduce((n, d) => n + d.items.reduce((m, i) => m + i.qty, 0), 0) ?? 0

const withBusy = async (variantId: string, fn: () => Promise<void>) => {
  set({ busy: [...state.busy, variantId], notice: null })
  try { await fn() } catch (e) { fail(e instanceof ApiFail && e.status === 429 ? "rate_limited" : "error") } finally { set({ busy: state.busy.filter((b) => b !== variantId) }) }
}

/** Adds one of a variant to the basket: no questions asked. The first add starts the guest session. */
export async function addVariant(variantId: string, qty = 1) {
  await withBusy(variantId, async () => {
    await api.ensureGuest()
    let cart = await api.getCart()
    const synced = await syncCart(cart)
    if (!synced) return
    cart = synced
    let delivery = cart.deliveries[0]
    if (!delivery) {
      cart = await api.addDelivery(state.country ? { countryCode: state.country as NonNullable<CartDto["countryCode"]>, region: state.region ?? undefined } : {})
      delivery = cart.deliveries[0]
    }
    if (!delivery) throw new Error("no delivery")
    set({ cart: await api.addItem(delivery.id, { variantId, qty }) })
  }).catch((e) => { if (e instanceof ApiFail && e.status < 500) fail(e.status === 429 ? "rate_limited" : "error") })
}

/**
 * Brings the basket in line with the shop country and buyer region. A basket started before the single catalog may be
 * for another country (or have no country but an address elsewhere): its deliveries are dropped and it moves to Iran,
 * with a notice, instead of ending in 409 country_mismatch forever. The region is written so per-region product hiding
 * applies at add, quote and order (region hiding is a storefront rule, not a compliance control). Null = failed (notice set).
 */
export async function syncCart(known?: CartDto): Promise<CartDto | null> {
  let cart = known ?? (await api.getCart())
  const country = (state.country ?? "IR") as NonNullable<CartDto["countryCode"]>
  try {
    let rebased = false
    if (cart.countryCode !== country && cart.deliveries.length > 0) {
      for (const d of cart.deliveries) cart = await api.removeDelivery(d.id)
      rebased = true
    }
    if (cart.countryCode !== country || (state.region && cart.region !== state.region)) cart = await api.setCartCountry(country, state.region ?? undefined)
    set(rebased ? { cart, notice: "rebased" } : { cart })
    return cart
  } catch (e) {
    if (!(e instanceof ApiFail)) throw e
    set({ cart })
    fail("mismatch")
    return null
  }
}

export async function setQty(variantId: string, qty: number) {
  const item = findItem(state.cart, variantId)
  if (!item) return
  await withBusy(variantId, async () => {
    set({ cart: qty <= 0 ? await api.removeItem(item.id) : await api.updateItem(item.id, { qty: Math.min(99, qty) }) })
  })
}
