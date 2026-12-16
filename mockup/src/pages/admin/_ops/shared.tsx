import { Check, Circle } from "lucide-react"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"

export const sevTone = (s: string) => (s === "high" ? "bad" : s === "med" ? "warn" : "neutral") as "bad" | "warn" | "neutral"

export function Section({ title, action, children, className }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn("gap-3 p-4", className)}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  )
}

export function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1 text-sm">
      <span className="text-ink-600">{k}</span>
      <span className="text-end font-medium text-ink-900 tabular">{v}</span>
    </div>
  )
}

export type TrailItem = { who: string; what: string; when: string; agent?: boolean }
/** AuditTrail timeline (design system §6). */
export function AuditTrail({ items }: { items: TrailItem[] }) {
  return (
    <ol className="space-y-3 border-s border-line-200 ps-4">
      {items.map((i, n) => (
        <li key={n} className="relative text-sm">
          <span className="absolute -start-[21px] top-1.5 size-2.5 rounded-full bg-brand-600" />
          <div><b>{i.who}</b>{i.agent && <span className="ms-1 rounded bg-info/10 px-1 text-[10px] text-info">agent</span>} {i.what}</div>
          <div className="text-xs text-ink-400">{i.when}</div>
        </li>
      ))}
    </ol>
  )
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <div className="flex items-center gap-1">
      {steps.map((s, i) => (
        <div key={s} className="flex flex-1 flex-col items-center gap-1">
          <div className={cn("flex size-7 items-center justify-center rounded-full text-xs font-semibold", i < current ? "bg-brand-600 text-white" : i === current ? "bg-saffron-500 text-ink-900" : "bg-surface-100 text-ink-400")}>
            {i < current ? <Check className="size-4" /> : i + 1}
          </div>
          <span className={cn("text-[10px]", i === current ? "font-semibold text-ink-900" : "text-ink-400")}>{s}</span>
        </div>
      ))}
    </div>
  )
}
export const Dot = ({ className }: { className?: string }) => <Circle className={cn("size-2 fill-current", className)} />

export const lines = [
  { id: 1, name: "Tarom rice (Hashemi) 5 kg", emoji: "🍚", qty: 1, estIrr: 21_900_000, usd: 21.0 },
  { id: 2, name: "Whole chicken ~1.8 kg", emoji: "🍗", qty: 2, estIrr: 14_400_000, usd: 13.8 },
  { id: 3, name: "Eggs (tray of 30)", emoji: "🥚", qty: 1, estIrr: 4_800_000, usd: 4.6 },
  { id: 4, name: "Lighvan cheese 400 g", emoji: "🧀", qty: 2, estIrr: 7_900_000, usd: 7.6 },
  { id: 5, name: "Pomegranates (Saveh) ~1 kg", emoji: "🍎", qty: 3, estIrr: 10_600_000, usd: 10.2 },
  { id: 6, name: "Adult diapers (M) 10 pcs", emoji: "🧻", qty: 1, estIrr: 9_300_000, usd: 8.9 },
]
export const customers = [
  { id: "c1", name: "Ali Rezaei", country: "🇨🇦", email: "ali.r@example.com", recipients: 4, ltv: 1284, orders: 19, risk: "low" },
  { id: "c2", name: "Neda K.", country: "🇩🇪", email: "neda.k@example.com", recipients: 2, ltv: 412, orders: 6, risk: "low" },
  { id: "c3", name: "Kian S.", country: "🇺🇸", email: "kian.s@example.com", recipients: 1, ltv: 69, orders: 1, risk: "med" },
  { id: "c4", name: "Shirin A.", country: "🇬🇧", email: "shirin.a@example.com", recipients: 3, ltv: 980, orders: 14, risk: "low" },
  { id: "c5", name: "Darius P.", country: "🇦🇺", email: "darius.p@example.com", recipients: 2, ltv: 655, orders: 9, risk: "low" },
  { id: "c6", name: "Maryam T.", country: "🇸🇪", email: "maryam.t@example.com", recipients: 1, ltv: 133, orders: 3, risk: "med" },
  { id: "c7", name: "Farhad N.", country: "🇨🇦", email: "farhad.n@example.com", recipients: 2, ltv: 340, orders: 5, risk: "high" },
  { id: "c8", name: "Leyla G.", country: "🇳🇱", email: "leyla.g@example.com", recipients: 1, ltv: 27, orders: 1, risk: "low" },
]
export const trail: TrailItem[] = [
  { who: "Stripe", what: "charge succeeded (3DS passed)", when: "16 Dec 08:02" },
  { who: "system", what: "order queued for fulfillment", when: "16 Dec 08:02" },
  { who: "ops-agent", what: "suggested vendor Hyperstar Saadat Abad", when: "16 Dec 08:05", agent: true },
  { who: "Sara (ops)", what: "approved suggestion and assigned Reza M.", when: "16 Dec 08:20" },
]
