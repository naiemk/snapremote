"use client"

import { usePathname } from "next/navigation"
import { Search } from "lucide-react"

/** Big rounded search box in the header; the search page has its own. */
export function HeaderSearch({ placeholder }: { placeholder: string }) {
  if (usePathname() === "/search") return null
  return (
    <form action="/search" role="search" className="relative">
      <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-ink-400" />
      <input name="q" type="search" enterKeyHint="search" maxLength={100} placeholder={placeholder} aria-label={placeholder} data-testid="header-search" className="h-11 w-full rounded-2xl bg-surface-100 ps-11 pe-4 text-sm outline-none focus:ring-2 focus:ring-brand-600/40" />
    </form>
  )
}
