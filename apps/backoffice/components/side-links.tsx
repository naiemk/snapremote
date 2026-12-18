"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Bell, Boxes, MapPin, ClipboardList, Globe, Headset, Landmark, LayoutDashboard, Menu, Repeat, Settings, Tag, Truck, UserCog } from "lucide-react"
import { Button, Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger, cn } from "@snapremote/ui"
import { useState } from "react"

const icons = {
  dashboard: LayoutDashboard, catalog: Boxes, pricing: Tag, countries: Globe, staff: UserCog, finance: Landmark, alerts: Bell, settings: Settings,
  orders: ClipboardList, areas: MapPin, notifications: Bell, fulfilment: Truck, substitutions: Repeat, support: Headset,
} as const
export type SideItem = { href: string; label: string; icon: string }

function Links({ items, onNavigate }: { items: SideItem[]; onNavigate?: () => void }) {
  const path = usePathname()
  const roots = items.map((i) => i.href)
  return (
    <nav className="flex flex-col gap-1 p-2">
      {items.map((n) => {
        const Icon = icons[n.icon as keyof typeof icons] ?? LayoutDashboard
        const active = path === n.href || (path.startsWith(n.href + "/") && !roots.some((r) => r !== n.href && r.startsWith(n.href + "/")))
        return (
          <Link key={n.href} href={n.href} onClick={onNavigate} className={cn("flex items-center gap-2 rounded-md px-3 py-2 text-sm text-ink-600 hover:bg-surface-100", active && "bg-brand-50 font-medium text-brand-700")}>
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{n.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}

export function SideLinks({ items }: { items: SideItem[] }) {
  return <Links items={items} />
}

export function MobileMenu({ items, title, menuLabel, rtl }: { items: SideItem[]; title: string; menuLabel: string; rtl: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden" aria-label={menuLabel}>
          <Menu />
        </Button>
      </SheetTrigger>
      <SheetContent side={rtl ? "right" : "left"}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
        </SheetHeader>
        <Links items={items} onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  )
}
