"use client"

import { setPref, useStore } from "../../lib/cart-store"
import { cn } from "@snapremote/ui"

/** "Next available slot" vs "Pick a day": a UI preference used when the first item opens a delivery. */
export function SlotToggle({ labels, locale }: { labels: { next: string; pick: string; none: string }; locale: string }) {
  const pref = useStore((s) => s.pref)
  const dates = useStore((s) => s.dates)
  const fmt = new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : locale, { weekday: "short", day: "numeric", month: "short" })
  const seg = (on: boolean) => cn("flex-1 rounded-full px-3 py-1.5 text-xs font-semibold transition", on ? "bg-white text-brand-700 shadow-sm" : "text-ink-600")
  return (
    <div>
      <div className="flex rounded-full bg-surface-100 p-1" role="group">
        <button type="button" className={seg(pref.mode === "next")} onClick={() => setPref({ mode: "next", date: null })}>{labels.next}</button>
        <button type="button" className={seg(pref.mode === "day")} onClick={() => setPref({ mode: "day", date: pref.date ?? dates[0] ?? null })}>{labels.pick}</button>
      </div>
      {pref.mode === "day" && (
        <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4">
          {dates.length === 0 && <span className="text-xs text-ink-400">{labels.none}</span>}
          {dates.slice(0, 10).map((d) => (
            <button key={d} type="button" onClick={() => setPref({ mode: "day", date: d })} className={cn("shrink-0 rounded-full border px-3 py-1 text-xs", pref.date === d ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line-200 bg-white")}>
              {fmt.format(new Date(`${d}T12:00:00`))}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
