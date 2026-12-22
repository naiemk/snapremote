"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { X } from "lucide-react"
import { bootStore, useStore } from "../../lib/cart-store"

const KEY = "sr-signin-dismissed"

/** Soft, dismissible nudge above the tab bar. Never blocks cart or checkout. */
export function SigninBar({ labels }: { labels: { text: string; button: string; dismiss: string } }) {
  const signedIn = useStore((s) => s.signedIn)
  const anonymous = useStore((s) => s.anonymous)
  const pathname = usePathname()
  const [hidden, setHidden] = useState(true)
  useEffect(() => {
    bootStore()
    try { setHidden(localStorage.getItem(KEY) === "1") } catch { setHidden(false) }
  }, [])
  // Checkout has its own sign-in link in step 1, and the bar would cover the form.
  if (pathname?.startsWith("/checkout") || hidden || signedIn === null || (signedIn && !anonymous)) return null
  return (
    <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 px-3 md:hidden" data-testid="signin-bar">
      <div className="mx-auto flex max-w-md items-center gap-2 rounded-2xl bg-white p-2.5 ps-4 shadow-lg ring-1 ring-line-200">
        <span className="min-w-0 flex-1 text-xs leading-snug text-ink-600">{labels.text}</span>
        <Link href="/account" className="shrink-0 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white">{labels.button}</Link>
        <button type="button" aria-label={labels.dismiss} onClick={() => { try { localStorage.setItem(KEY, "1") } catch { /* ignore */ } setHidden(true) }} className="shrink-0 rounded-full p-1 text-ink-400"><X className="size-4" /></button>
      </div>
    </div>
  )
}
