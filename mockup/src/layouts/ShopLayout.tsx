import { Link, NavLink, Outlet, useLocation } from "react-router-dom"
import { Home, LayoutGrid, Package, ShoppingBasket, User, Search, Languages } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useApp } from "@/lib/store"
import { cn } from "@/lib/utils"
import { MockBanner } from "./MockBanner"
import { useEffect } from "react"

export function Logo({ className }: { className?: string }) {
  return (
    <Link to="/shop" className={cn("flex items-center gap-1.5 font-bold tracking-tight text-brand-700", className)}>
      <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-sm text-white">S</span>
      SnapRemote
    </Link>
  )
}

export function LangCurrencySwitcher() {
  const { lang, setLang, currency, setCurrency } = useApp()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <Languages /> {lang.toUpperCase()} · {currency}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Language</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => setLang("en")}>English</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setLang("fa")}>فارسی (RTL)</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setLang("sv")}>Svenska</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Pay in</DropdownMenuLabel>
        {(["USD", "EUR", "CAD"] as const).map((c) => (
          <DropdownMenuItem key={c} onClick={() => setCurrency(c)}>
            {c}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default function ShopLayout() {
  const { cartCount, t } = useApp()
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  const nav = [
    { to: "/shop", icon: Home, label: t("Home", "خانه"), end: true },
    { to: "/shop/search", icon: LayoutGrid, label: t("Shop", "فروشگاه") },
    { to: "/shop/packages", icon: Package, label: t("Packages", "بسته‌ها") },
    { to: "/shop/cart", icon: ShoppingBasket, label: t("Cart", "سبد"), badge: cartCount },
    { to: "/shop/account", icon: User, label: t("Me", "من") },
  ]
  return (
    <div className="min-h-svh bg-surface-50">
      <MockBanner />
      <header className="sticky top-0 z-30 border-b border-line-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Logo />
          <nav className="ms-6 hidden items-center gap-1 md:flex">
            {[
              { to: "/shop/search", l: t("Shop", "فروشگاه") },
              { to: "/shop/packages", l: t("Packages", "بسته‌ها") },
              { to: "/shop/occasions/holiday", l: t("Holidays 🎄", "یلدا 🍉") },
              { to: "/shop/orders", l: t("Orders", "سفارش‌ها") },
              { to: "/shop/recipients", l: t("Recipients", "گیرندگان") },
              { to: "/shop/subscriptions", l: t("Subscriptions", "اشتراک‌ها") },
            ].map((n) => (
              <NavLink key={n.to} to={n.to} className={({ isActive }) => cn("rounded-md px-2.5 py-1.5 text-sm text-ink-600 hover:bg-surface-100", isActive && "bg-brand-50 text-brand-700")}>
                {n.l}
              </NavLink>
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-1">
            <Button asChild variant="ghost" size="icon" aria-label="Search">
              <Link to="/shop/search">
                <Search />
              </Link>
            </Button>
            <LangCurrencySwitcher />
            <Button asChild variant="ghost" size="sm" className="relative hidden md:inline-flex">
              <Link to="/shop/cart">
                <ShoppingBasket /> {t("Cart", "سبد")}
                {cartCount > 0 && <Badge className="ms-1">{cartCount}</Badge>}
              </Link>
            </Button>
            <Button asChild variant="ghost" size="icon" className="hidden md:inline-flex" aria-label="Account">
              <Link to="/shop/account">
                <User />
              </Link>
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-4 pb-28 md:pb-12">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="grid grid-cols-5">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cn("relative flex flex-col items-center gap-0.5 py-2 text-[11px] text-ink-400", isActive && "text-brand-600")}>
              <n.icon className="size-5" />
              {n.label}
              {!!n.badge && <span className="absolute top-1 start-1/2 ms-2 rounded-full bg-pomegranate-600 px-1.5 text-[10px] text-white">{n.badge}</span>}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}
