"use client"

import Link from "next/link"
import { useState } from "react"
import { ChevronDown, MapPin } from "lucide-react"
import { placeOf, selectAddress, useStore } from "../../lib/cart-store"

export type PickerLabels = { deliverTo: string; choose: string; manage: string; close: string }

/**
 * Header "Deliver to": an optional shortcut to pick among saved addresses (preselected at checkout).
 * It never blocks adding to the basket, and with no saved address it just links to the address page.
 */
export function DeliveryPicker({ labels, locale }: { labels: PickerLabels; locale?: string }) {
  const recipients = useStore((s) => s.recipients) ?? []
  const addressId = useStore((s) => s.addressId)
  const country = useStore((s) => s.country)
  const [open, setOpen] = useState(false)
  const all = recipients.flatMap((r) => r.addresses.filter((a) => !country || a.countryCode === country).map((a) => ({ id: a.id, name: r.name, place: placeOf(a, locale) })))
  const current = all.find((a) => a.id === addressId)
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="deliver-to" className="flex w-full min-w-0 items-center gap-1.5 text-start">
        <MapPin className="size-4 shrink-0 text-brand-600" />
        <span className="min-w-0 leading-tight">
          <span className="block text-[11px] text-ink-400">{labels.deliverTo}</span>
          <span className="block truncate text-sm font-semibold text-ink-900">{current ? [current.name, current.place].filter(Boolean).join(" · ") : labels.choose}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-ink-400" />
      </button>
      {open && (
        <div className="absolute start-0 top-full z-50 mt-2 w-72 max-w-[85vw] rounded-2xl border border-line-200 bg-white p-2 shadow-lg">
          <ul>
            {all.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => { selectAddress(a.id); setOpen(false) }} className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-start text-sm ${a.id === addressId ? "bg-brand-50" : "hover:bg-surface-100"}`}>
                  <span className="font-medium">{a.name}</span>
                  <span className="text-ink-400">{a.place}</span>
                </button>
              </li>
            ))}
          </ul>
          <Link href="/account/addresses" onClick={() => setOpen(false)} className="mt-1 block rounded-xl px-3 py-2 text-sm font-medium text-brand-700 underline">{labels.manage}</Link>
        </div>
      )}
    </div>
  )
}
