import { NavLink, Outlet, useLocation } from "react-router-dom"
import { ListChecks, Wallet, WifiOff } from "lucide-react"
import { useEffect, useState } from "react"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { MockBanner } from "./MockBanner"

/** Phone-sized shell for the Iran-side fulfiller PWA. Shown in a device frame on desktop. */
export default function FulfillerLayout() {
  const { pathname } = useLocation()
  const [offline, setOffline] = useState(false)
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  return (
    <div className="min-h-svh bg-ink-900/5">
      <MockBanner />
      <div className="mx-auto flex max-w-[420px] flex-col md:my-6 md:overflow-hidden md:rounded-[2rem] md:border-8 md:border-ink-900 md:shadow-xl">
        <header className="flex items-center justify-between bg-brand-700 px-4 py-3 text-white">
          <div>
            <div className="text-sm font-semibold">SnapRemote · Fulfiller</div>
            <div className="text-xs text-white/70">Reza M. · Tehran north</div>
          </div>
          <label className="flex items-center gap-2 text-xs">
            Simulate offline <Switch checked={offline} onCheckedChange={setOffline} />
          </label>
        </header>
        {offline && (
          <div className="flex items-center gap-2 bg-saffron-500 px-4 py-2 text-xs font-medium text-ink-900">
            <WifiOff className="size-4" /> Offline: 3 actions queued, will sync when back online
          </div>
        )}
        <main className="min-h-[640px] flex-1 bg-surface-50 p-4 pb-24">
          <Outlet />
        </main>
        <nav className="sticky bottom-0 grid grid-cols-2 border-t border-line-200 bg-white">
          {[
            { to: "/fulfiller", icon: ListChecks, label: "Queue", end: true },
            { to: "/fulfiller/float", icon: Wallet, label: "Float & receipts" },
          ].map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cn("flex flex-col items-center gap-0.5 py-2 text-xs text-ink-400", isActive && "text-brand-600")}>
              <n.icon className="size-5" />
              {n.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  )
}
