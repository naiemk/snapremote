"use client"

import { useEffect } from "react"
import { bootStore, clearNotice, setShopCountry, useStore } from "../../lib/cart-store"

/** Starts the cart store once, tells it the shop country, and shows the last add-to-cart problem inline (no toast library in the shop). */
export function CartBoot({ country, labels }: { country: string | null; labels: Record<"error" | "mismatch", string> }) {
  const notice = useStore((s) => s.notice)
  useEffect(() => bootStore(), [])
  useEffect(() => setShopCountry(country), [country])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(clearNotice, 6000)
    return () => clearTimeout(id)
  }, [notice])
  if (!notice) return null
  return (
    <div role="alert" className="fixed inset-x-3 bottom-24 z-50 mx-auto max-w-md rounded-xl bg-ink-900 px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
      {labels[notice]}
    </div>
  )
}
