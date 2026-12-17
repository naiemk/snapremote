import { Link } from "react-router-dom"
import { ShoppingBasket, LayoutDashboard, Smartphone, Link2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { routes, type AppKey } from "@/routes"
import { MockBanner } from "@/layouts/MockBanner"

const apps: { key: AppKey; title: string; who: string; icon: typeof ShoppingBasket; start: string }[] = [
  { key: "shop", title: "Shop", who: "Buyers abroad: browse, packages, multi-recipient checkout, tracking", icon: ShoppingBasket, start: "/shop" },
  { key: "admin", title: "Back office", who: "Ops, catalog, CFO, risk, AI agents (MCP), settings", icon: LayoutDashboard, start: "/admin" },
  { key: "fulfiller", title: "Fulfiller app", who: "Local phone app: place with vendors, receipts, proof of delivery", icon: Smartphone, start: "/fulfiller" },
  { key: "public", title: "Recipient link", who: "What the recipient family sees (Farsi, no login)", icon: Link2, start: "/t/x7k2m9" },
]

export default function Hub() {
  return (
    <div className="min-h-svh bg-surface-50">
      <MockBanner />
      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="mb-8">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-saffron-50 px-3 py-1 text-xs font-medium text-[#8a5a00]">Clickable mockup · v0.2 · all data is fake</div>
          <h1 className="text-3xl font-bold tracking-tight">
            <span className="text-brand-700">SnapRemote</span>: groceries for friends and family anywhere in the world, paid from abroad
          </h1>
          <p className="mt-2 max-w-2xl text-ink-600">
            Every screen of the three apps plus the recipient link. Nothing is saved and no payment is real. Tell us what feels wrong, missing or confusing.
          </p>
        </div>
        <div className="mb-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {apps.map((a) => (
            <Card key={a.key} className="justify-between">
              <CardHeader>
                <a.icon className="mb-2 size-6 text-brand-600" />
                <CardTitle>{a.title}</CardTitle>
                <CardDescription>{a.who}</CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild className="w-full">
                  <Link to={a.start}>Open</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
        <div className="grid gap-8 md:grid-cols-2">
          {apps.map((a) => {
            const rs = routes.filter((r) => r.app === a.key)
            const groups = [...new Set(rs.map((r) => r.group))]
            return (
              <section key={a.key}>
                <h2 className="mb-3 text-lg font-semibold">{a.title} · {rs.length} screens</h2>
                {groups.map((g) => (
                  <div key={g} className="mb-3">
                    <div className="mb-1 text-xs font-medium tracking-wide text-ink-400 uppercase">{g}</div>
                    <ul className="space-y-0.5">
                      {rs.filter((r) => r.group === g).map((r) => (
                        <li key={r.path}>
                          <Link to={r.sample ?? r.path} className="flex justify-between gap-3 rounded-md px-2 py-1 text-sm hover:bg-white">
                            <span>{r.title}</span>
                            <span className="font-mono text-xs text-ink-400">{r.sample ?? r.path}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
