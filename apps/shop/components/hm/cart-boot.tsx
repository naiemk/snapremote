"use client"

import { useEffect } from "react"
import { bootStore, clearNotice, useStore } from "../../lib/cart-store"

/** Starts the cart store once and shows the last add-to-cart problem inline (no toast library in the shop). */
export function CartBoot({ labels }: { labels: Record<"noAddress" | "noDates" | "error", string> }) {
  const notice = useStore((s) => s.notice)
  useEffect(() => bootStore(), [])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(clearNotice, 4000)
    return () => clearTimeout(id)
  }, [notice])
  if (!notice) return null
  return (
    <div role="alert" className="fixed inset-x-3 bottom-24 z-50 mx-auto max-w-md rounded-xl bg-ink-900 px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
      {labels[notice]}
    </div>
  )
}
