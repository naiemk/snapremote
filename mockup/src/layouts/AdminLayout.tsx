import { Link, Outlet, useLocation, useNavigate } from "react-router-dom"
import { useEffect, useState } from "react"
import {
  LayoutDashboard, ShoppingCart, Truck, Store, Users, MapPinned, UserRound, Headset, Boxes, ClipboardCheck, PackageOpen,
  BadgeDollarSign, Landmark, BookOpen, Wallet, Scale, FileBarChart, Bell, ShieldCheck, ScrollText, Bot, Settings, UserCog, Search, Smartphone,
} from "lucide-react"
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuBadge,
  SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger,
} from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { MockBanner } from "./MockBanner"
import { routes } from "@/routes"
import { alerts } from "@/data/mock"
import { useApp } from "@/lib/store"

const groups = [
  { label: "Operations", items: [
    { to: "/admin", icon: LayoutDashboard, label: "Dashboard" },
    { to: "/admin/orders", icon: ShoppingCart, label: "Orders" },
    { to: "/admin/fulfillment", icon: Truck, label: "Fulfillment", badge: 6 },
    { to: "/admin/vendors", icon: Store, label: "Vendors" },
    { to: "/admin/fulfillers", icon: Users, label: "Fulfillers & floats" },
    { to: "/admin/areas", icon: MapPinned, label: "Service areas" },
  ]},
  { label: "Customers", items: [
    { to: "/admin/customers", icon: UserRound, label: "Customers" },
    { to: "/admin/care", icon: Headset, label: "Care inbox", badge: 4 },
  ]},
  { label: "Catalog", items: [
    { to: "/admin/catalog", icon: Boxes, label: "Catalog" },
    { to: "/admin/review", icon: ClipboardCheck, label: "Review queue", badge: 7 },
    { to: "/admin/packages", icon: PackageOpen, label: "Packages" },
    { to: "/admin/pricing", icon: BadgeDollarSign, label: "Pricing & margins" },
  ]},
  { label: "Finance", items: [
    { to: "/admin/finance", icon: Landmark, label: "CFO dashboard" },
    { to: "/admin/finance/ledger", icon: BookOpen, label: "Ledger" },
    { to: "/admin/finance/treasury", icon: Wallet, label: "Treasury & floats" },
    { to: "/admin/finance/disputes", icon: Scale, label: "Disputes", badge: 2 },
    { to: "/admin/finance/reports", icon: FileBarChart, label: "Reports & close" },
  ]},
  { label: "Risk & control", items: [
    { to: "/admin/alerts", icon: Bell, label: "Alerts", badge: alerts.length },
    { to: "/admin/compliance", icon: ShieldCheck, label: "Compliance" },
    { to: "/admin/audit", icon: ScrollText, label: "Audit log" },
  ]},
  { label: "Platform", items: [
    { to: "/admin/agents", icon: Bot, label: "Agents & MCP" },
    { to: "/admin/settings", icon: Settings, label: "Settings" },
    { to: "/admin/settings/staff", icon: UserCog, label: "Staff & roles" },
  ]},
]

export default function AdminLayout() {
  const { pathname } = useLocation()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const { lang } = useApp()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", h)
    return () => window.removeEventListener("keydown", h)
  }, [])
  const isActive = (to: string) => (to === "/admin" ? pathname === "/admin" : pathname === to || (pathname.startsWith(to + "/") && to !== "/admin/finance" && to !== "/admin/settings") || pathname === to)

  return (
    <div>
      <MockBanner />
      <SidebarProvider>
        <Sidebar side={lang === "fa" ? "right" : "left"} collapsible="icon" className="top-[22px] h-[calc(100svh-22px)]">
          <SidebarHeader>
            <Link to="/admin" className="flex items-center gap-2 px-1 py-1 font-semibold">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-sm text-white">S</span>
              <span className="truncate group-data-[collapsible=icon]:hidden">SnapRemote · Back office</span>
            </Link>
          </SidebarHeader>
          <SidebarContent>
            {groups.map((g) => (
              <SidebarGroup key={g.label}>
                <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
                <SidebarMenu>
                  {g.items.map((i) => (
                    <SidebarMenuItem key={i.to}>
                      <SidebarMenuButton asChild isActive={isActive(i.to)} tooltip={i.label}>
                        <Link to={i.to}>
                          <i.icon />
                          <span>{i.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {i.badge && <SidebarMenuBadge>{i.badge}</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            ))}
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild tooltip="Fulfiller app">
                  <Link to="/fulfiller">
                    <Smartphone />
                    <span>Open fulfiller app</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset className="min-w-0 bg-surface-50">
          <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line-200 bg-white px-4">
            <SidebarTrigger />
            <Button variant="outline" size="sm" className="w-64 justify-start text-ink-400" onClick={() => setOpen(true)}>
              <Search /> Search orders, customers, pages… <kbd className="ms-auto text-[10px]">⌘K</kbd>
            </Button>
            <div className="ms-auto flex items-center gap-2">
              <span className="hidden rounded-md bg-saffron-50 px-2 py-1 text-xs font-medium text-[#8a5a00] sm:inline">srtest · Stripe test mode</span>
              <Button asChild variant="ghost" size="icon" aria-label="Alerts">
                <Link to="/admin/alerts" className="relative">
                  <Bell />
                  <span className="absolute top-1 end-1 size-2 rounded-full bg-pomegranate-600" />
                </Link>
              </Button>
              <Avatar className="size-8">
                <AvatarFallback className="bg-brand-50 text-xs text-brand-700">NK</AvatarFallback>
              </Avatar>
            </div>
          </header>
          <div className="p-4 md:p-6">
            <Outlet />
          </div>
        </SidebarInset>
      </SidebarProvider>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Jump to page, order or customer…" />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Orders">
            {["SR-10482", "SR-10481", "SR-10479"].map((id) => (
              <CommandItem key={id} onSelect={() => { nav(`/admin/orders/${id}`); setOpen(false) }}>{id}</CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Pages">
            {routes.filter((r) => r.app === "admin" && !r.path.includes(":")).map((r) => (
              <CommandItem key={r.path} onSelect={() => { nav(r.path); setOpen(false) }}>{r.title}</CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </div>
  )
}
