"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Home, Info, Package, ShoppingBasket, User } from "lucide-react"
import { cn } from "@snapremote/ui"
import { bootStore, cartCount, useStore } from "../lib/cart-store"
import { useEffect } from "react"

const icons = { home: Home, info: Info, cart: ShoppingBasket, orders: Package, account: User }
export type NavItem = { href: string; label: string; icon: keyof typeof icons }

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"))

export function BottomNav({ items, label }: { items: NavItem[]; label: string }) {
  const path = usePathname()
  const count = useStore((st) => cartCount(st.cart))
  useEffect(() => bootStore(), [])
  return (
    <nav aria-label={label} className="fixed inset-x-0 bottom-0 z-30 border-t border-line-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
      <div className="grid grid-cols-4">
        {items.map((n) => {
          const Icon = icons[n.icon]
          return (
            <Link key={n.href} href={n.href} className={cn("flex min-w-0 flex-col items-center gap-0.5 px-1 py-2 text-[11px] text-ink-400 h-14 justify-center", isActive(path, n.href) && "text-brand-600")}>
              <span className="relative">
                <Icon className="size-6" />
                {n.icon === "cart" && count > 0 && (
                  <span data-testid="cart-badge" className="absolute -end-2 -top-1.5 flex min-w-4 items-center justify-center rounded-full bg-pomegranate-600 px-1 text-[10px] leading-4 font-bold text-white">{count}</span>
                )}
              </span>
              <span className="max-w-full truncate">{n.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

export function TopNav({ items, label }: { items: NavItem[]; label: string }) {
  const path = usePathname()
  return (
    <nav aria-label={label} className="ms-6 hidden items-center gap-1 md:flex">
      {items.map((n) => (
        <Link key={n.href} href={n.href} className={cn("rounded-md px-2.5 py-1.5 text-sm text-ink-600 hover:bg-surface-100", isActive(path, n.href) && "bg-brand-50 text-brand-700")}>
          {n.label}
        </Link>
      ))}
    </nav>
  )
}
