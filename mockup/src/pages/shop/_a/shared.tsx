import { CalendarDays, Gift } from "lucide-react"
import { cn } from "@/lib/utils"
import { productById, recipients, type Recipient } from "@/data/mock"
import type { CartLine } from "@/lib/store"

export const DELIVERY_FEE = 2.5
export const rById = (id: string): Recipient => recipients.find((r) => r.id === id) ?? recipients[0]

/** Next delivery days by city (hard-coded). */
export const daysFor = (city: string) =>
  city === "Dallas, TX"
    ? [{ id: "thu", label: "Thu 18 Dec", sub: "Afternoon only" }, { id: "sat", label: "Sat 20 Dec", sub: "Afternoon only" }, { id: "sun", label: "Sun 21 Dec", sub: "Holiday eve" }]
    : [{ id: "wed", label: "Wed 17 Dec", sub: "Cutoff in 3h 20m" }, { id: "thu", label: "Thu 18 Dec", sub: "" }, { id: "fri", label: "Fri 19 Dec", sub: "" }, { id: "sat", label: "Sat 20 Dec", sub: "" }, { id: "sun", label: "Sun 21 Dec", sub: "Holiday eve" }]
export const nextDay = (rid: string) => daysFor(rById(rid).city)[0].label

export type Group = { recipient: Recipient; lines: CartLine[]; subtotal: number; fee: number; weighed: boolean }
export function groupCart(cart: CartLine[]): Group[] {
  const ids = Array.from(new Set(cart.map((l) => l.recipientId)))
  return ids.map((id) => {
    const lines = cart.filter((l) => l.recipientId === id)
    const subtotal = lines.reduce((s, l) => s + l.qty * productById(l.productId).price, 0)
    return { recipient: rById(id), lines, subtotal, fee: subtotal >= 60 ? 0 : DELIVERY_FEE, weighed: lines.some((l) => productById(l.productId).weighed) }
  })
}

export function DayChip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700", className)}>
      <CalendarDays className="size-3" /> {children}
    </span>
  )
}
export function GiftChip({ on }: { on: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs", on ? "bg-saffron-50 text-[#8a5a00]" : "bg-surface-100 text-ink-400")}>
      <Gift className="size-3" /> {on ? "Gift message" : "No gift message"}
    </span>
  )
}

export const EST_NOTE_EN = "Weighed items are estimates. We buy the closest weight in the local store; you're refunded or charged the small difference (capped at 10%) after delivery."
export const EST_NOTE_FA = "قیمت اقلام وزنی تخمینی است. پس از تحویل، اختلاف کوچک قیمت به شما برگردانده یا از شما کسر می‌شود."

/** Delivery window + day picker: horizontal day chips, then window radio chips. */
export function DeliveryDayPicker({ city, day, window: win, onDay, onWindow }: { city: string; day: string; window: string; onDay: (d: string) => void; onWindow: (w: string) => void }) {
  const days = daysFor(city)
  const windows = city === "Dallas, TX" ? ["Afternoon 2–6pm"] : ["Morning 9–12", "Afternoon 2–6pm", "Evening 6–9pm"]
  return (
    <div className="space-y-2">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {days.map((d) => (
          <button key={d.id} onClick={() => onDay(d.id)} className={cn("shrink-0 rounded-xl border px-3 py-2 text-start text-sm", day === d.id ? "border-brand-600 bg-brand-50" : "border-line-200 bg-white")}>
            <div className="font-medium">{d.label}</div>
            <div className="text-[11px] text-ink-400">{d.sub || "Available"}</div>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {windows.map((w) => (
          <button key={w} onClick={() => onWindow(w)} className={cn("rounded-full border px-3 py-1 text-xs", win === w ? "border-brand-600 bg-brand-600 text-white" : "border-line-200 bg-white text-ink-600")}>
            {w}
          </button>
        ))}
      </div>
    </div>
  )
}
