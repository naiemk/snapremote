"use client"

import Link from "next/link"
import { Minus, Plus } from "lucide-react"
import { addVariant, findItem, setQty, useStore } from "../../lib/cart-store"

/** "+" on the photo corner: one tap adds, then it becomes a -/qty/+ stepper. */
export function QtyControl({ variantId, slug, name, labels }: { variantId: string | null; slug: string; name: string; labels: { add: string; inc: string; dec: string; options: string } }) {
  const cart = useStore((s) => s.cart)
  const rid = useStore((s) => s.recipientId)
  const busy = useStore((s) => (variantId ? s.busy.includes(variantId) : false))
  const pos = "absolute bottom-2 end-2"
  if (!variantId) {
    return <Link href={`/p/${slug}`} aria-label={labels.options} className={`${pos} flex size-8 items-center justify-center rounded-xl bg-brand-50 text-brand-700 shadow-sm ring-1 ring-brand-600/20`}><Plus className="size-5" /></Link>
  }
  const qty = findItem(cart, rid, variantId)?.qty ?? 0
  if (qty === 0) {
    return (
      <button type="button" data-testid="quick-add" disabled={busy} aria-label={labels.add.replace("{name}", name)} onClick={() => void addVariant(variantId)} className={`${pos} flex size-8 items-center justify-center rounded-xl bg-brand-50 text-brand-700 shadow-sm ring-1 ring-brand-600/20 active:scale-95 disabled:opacity-60`}>
        <Plus className="size-5" />
      </button>
    )
  }
  return (
    <div className={`${pos} flex items-center overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-brand-600/30 ${busy ? "opacity-70" : ""}`}>
      <button type="button" disabled={busy} aria-label={labels.inc} onClick={() => void setQty(variantId, qty + 1)} className="flex size-8 items-center justify-center text-brand-700"><Plus className="size-4" /></button>
      <span className="min-w-5 text-center text-sm font-semibold tabular-nums">{qty}</span>
      <button type="button" disabled={busy} aria-label={labels.dec} onClick={() => void setQty(variantId, qty - 1)} className="flex size-8 items-center justify-center text-brand-700"><Minus className="size-4" /></button>
    </div>
  )
}
