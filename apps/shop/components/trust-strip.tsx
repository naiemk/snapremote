import type { MessageKey } from "@snapremote/i18n"

const ITEMS = [
  { id: "secure", icon: "🔒" },
  { id: "delivery", icon: "🏠" },
  { id: "support", icon: "💬" },
] as const

/** Honest trust strip: only claims that are true of the live product. */
export function TrustStrip({ t }: { t: (k: MessageKey) => string }) {
  return (
    <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="trust-strip">
      {ITEMS.map((i) => (
        <div key={i.id} className="flex items-start gap-3 rounded-2xl border border-line-200 bg-white p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-saffron-50 text-xl" aria-hidden>{i.icon}</span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{t(`shop.trust.${i.id}.title` as MessageKey)}</p>
            <p className="text-xs text-ink-600">{t(`shop.trust.${i.id}.body` as MessageKey)}</p>
          </div>
        </div>
      ))}
    </section>
  )
}
