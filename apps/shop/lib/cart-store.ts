"use client"

import { useSyncExternalStore } from "react"
import type { CartDto, RecipientDto } from "@snapremote/schemas"
import { ApiFail, api } from "./api"

/**
 * Client-side buyer state for the storefront: the cart, the recipients, the chosen "deliver to" recipient
 * and the delivery-day preference. One tap on a product's "+" runs `addVariant`; no sign-in is required
 * (a guest session starts on the first cart write).
 */
export type SlotPref = { mode: "next" | "day"; date: string | null }
export type NoticeCode = "noAddress" | "noDates" | "error"
type State = {
  booted: boolean
  cart: CartDto | null
  recipients: RecipientDto[] | null
  recipientId: string | null
  pref: SlotPref
  dates: string[]
  pickerOpen: boolean
  pendingVariant: string | null
  busy: string[]
  notice: NoticeCode | null
  signedIn: boolean | null
  anonymous: boolean
}

const RECIPIENT_KEY = "sr-recipient"
const PREF_KEY = "sr-slot-pref"
const initial: State = { booted: false, cart: null, recipients: null, recipientId: null, pref: { mode: "next", date: null }, dates: [], pickerOpen: false, pendingVariant: null, busy: [], notice: null, signedIn: null, anonymous: false }

let state = initial
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const useStore = <T,>(sel: (s: State) => T): T => useSyncExternalStore(subscribe, () => sel(state), () => sel(initial))

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode: preference is optional */ } },
}

/** Where the chosen recipient's address lives, for the "deliver to" label. */
export const placeOf = (r: RecipientDto) => {
  const f = r.addresses[0]?.fields ?? {}
  return f.city ?? f.town ?? f.locality ?? ""
}

export function bootStore() {
  if (state.booted) return
  set({ booted: true })
  const rid = ls.get(RECIPIENT_KEY)
  let pref = state.pref
  try { const p = JSON.parse(ls.get(PREF_KEY) ?? "null") as SlotPref | null; if (p && (p.mode === "next" || p.mode === "day")) pref = p } catch { /* ignore */ }
  set({ recipientId: rid, pref })
  api.session().then(
    async (s) => {
      set({ signedIn: !!s?.user, anonymous: !!s?.user?.isAnonymous })
      if (!s?.user) return set({ recipients: [] })
      await Promise.all([refreshCart(), refreshRecipients()])
      void loadDates()
    },
    () => set({ recipients: [], signedIn: false }),
  )
}

export async function refreshCart() {
  try { set({ cart: await api.getCart() }) } catch { /* no cart yet */ }
}

export async function refreshRecipients(): Promise<RecipientDto[]> {
  const recipients = await api.listRecipients().then((d) => d.recipients, () => [] as RecipientDto[])
  let rid = state.recipientId
  if (!recipients.some((r) => r.id === rid)) rid = recipients.length === 1 ? recipients[0]!.id : null
  set({ recipients, recipientId: rid })
  return recipients
}

export function selectRecipient(id: string) {
  ls.set(RECIPIENT_KEY, id)
  set({ recipientId: id, pickerOpen: false, dates: [] })
  void loadDates()
  const pending = state.pendingVariant
  if (pending) { set({ pendingVariant: null }); void addVariant(pending) }
}

export const openPicker = () => set({ pickerOpen: true })
export const closePicker = () => set({ pickerOpen: false, pendingVariant: null })
export const clearNotice = () => set({ notice: null })

export function setPref(pref: SlotPref) {
  ls.set(PREF_KEY, JSON.stringify(pref))
  set({ pref })
}

/** Delivery days the selected recipient's address accepts (for "Pick a day"). */
export async function loadDates() {
  const r = state.recipients?.find((x) => x.id === state.recipientId)
  const addr = r?.addresses[0]
  if (!addr) return set({ dates: [] })
  try { set({ dates: (await api.serviceArea(addr.id)).orderableDates }) } catch { set({ dates: [] }) }
}

const fail = (code: NoticeCode) => set({ notice: code })

/** The cart item for a variant, preferring the chosen recipient's delivery. */
export function findItem(cart: CartDto | null, rid: string | null, variantId: string) {
  if (!cart) return null
  const ordered = [...cart.deliveries].sort((a, b) => Number(b.recipientId === rid) - Number(a.recipientId === rid))
  for (const d of ordered) { const it = d.items.find((i) => i.variantId === variantId); if (it) return it }
  return null
}
export const cartCount = (cart: CartDto | null) => cart?.deliveries.reduce((n, d) => n + d.items.reduce((m, i) => m + i.qty, 0), 0) ?? 0

const withBusy = async (variantId: string, fn: () => Promise<void>) => {
  set({ busy: [...state.busy, variantId], notice: null })
  try { await fn() } catch (e) { void e; fail("error") } finally { set({ busy: state.busy.filter((b) => b !== variantId) }) }
}

export async function addVariant(variantId: string) {
  let recipients = state.recipients
  if (recipients === null) recipients = await refreshRecipients()
  let rid = state.recipientId
  if (!recipients.some((r) => r.id === rid)) {
    if (recipients.length === 1) rid = recipients[0]!.id
    else return set({ pickerOpen: true, pendingVariant: variantId })
    set({ recipientId: rid }); ls.set(RECIPIENT_KEY, rid)
  }
  const r = recipients.find((x) => x.id === rid)!
  const addr = r.addresses[0]
  if (!addr) return fail("noAddress")
  await withBusy(variantId, async () => {
    await api.ensureGuest()
    let cart = await api.getCart()
    let delivery = cart.deliveries.find((d) => d.recipientId === r.id)
    if (!delivery) {
      const check = await api.serviceArea(addr.id)
      const { mode, date: want } = state.pref
      const date = mode === "day" && want && check.orderableDates.includes(want) ? want : check.orderableDates[0]
      if (!date) return fail("noDates")
      cart = await api.addDelivery({ recipientId: r.id, addressId: addr.id, deliveryDate: date, windowId: check.deliveryWindows[0]?.id ?? null })
      delivery = cart.deliveries.find((d) => d.recipientId === r.id)
    }
    if (!delivery) throw new Error("no delivery")
    set({ cart: await api.addItem(delivery.id, { variantId, qty: 1 }) })
  }).catch((e) => { if (e instanceof ApiFail && e.status < 500) fail("error") })
}

export async function setQty(variantId: string, qty: number) {
  const item = findItem(state.cart, state.recipientId, variantId)
  if (!item) return
  await withBusy(variantId, async () => {
    set({ cart: qty <= 0 ? await api.removeItem(item.id) : await api.updateItem(item.id, { qty: Math.min(99, qty) }) })
  })
}
