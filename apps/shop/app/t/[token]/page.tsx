import { Check } from "lucide-react"
import { Card, CardContent } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { TRACK_STEPS, trackStepIndex } from "../../../lib/orders"
import type { MessageKey } from "@snapremote/i18n"
import type { Tracking } from "../../../lib/api"

export const dynamic = "force-dynamic"

async function load(token: string): Promise<Tracking | null> {
  const base = (process.env.INTERNAL_API_URL ?? process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "")
  try {
    const res = await fetch(`${base}/v1/tracking/${encodeURIComponent(token)}`, { cache: "no-store", signal: AbortSignal.timeout(5000) })
    return res.ok ? ((await res.json()) as Tracking) : null
  } catch {
    return null
  }
}

/** Public tracking page: first name, status and day only. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const { t, locale } = await getT()
  const tr = await load(token)
  if (!tr) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{t("buy.track.notFound")}</p>
  const cur = trackStepIndex(tr.status)
  const fmt = (iso: string) => new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso))
  return (
    <div className="mx-auto max-w-md space-y-4" data-testid="tracking">
      <div className="rounded-2xl bg-brand-600 p-5 text-white">
        <h1 className="text-xl font-bold">{t("buy.track.title", { name: tr.recipientFirstName })}</h1>
        <p className="text-sm text-white/85">{tr.status === "delivered" && tr.deliveredAt ? t("buy.track.delivered", { date: fmt(tr.deliveredAt) }) : t("buy.track.date", { date: fmt(tr.deliveryDate) })}</p>
      </div>
      {tr.status === "cancelled" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{t("buy.track.cancelled")}</p>}
      {tr.status === "delayed" && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("buy.track.delayed")}</p>}
      {tr.status !== "cancelled" && (
        <Card>
          <CardContent className="py-4">
            <ol>
              {TRACK_STEPS.map((s, i) => (
                <li key={s} className="flex gap-3" aria-current={i === cur ? "step" : undefined}>
                  <div className="flex flex-col items-center">
                    <span className={`flex size-6 items-center justify-center rounded-full border-2 ${i <= cur ? "border-brand-600 bg-brand-600 text-white" : "border-line-200 bg-white"}`}>{i <= cur && <Check className="size-3.5" />}</span>
                    {i < TRACK_STEPS.length - 1 && <span className={`min-h-6 w-0.5 flex-1 ${i < cur ? "bg-brand-600" : "bg-line-200"}`} />}
                  </div>
                  <p className={`pb-4 text-sm font-medium ${i > cur ? "text-ink-400" : ""}`} data-testid={`step-${s}`}>{t(`buy.track.step.${s}` as MessageKey)}</p>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
