import Link from "next/link"
import { SCREENING_STATUSES, type ScreeningHitDto } from "@snapremote/schemas"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { ScreeningHitCard } from "../../../../components/screening-hit-card"

export const dynamic = "force-dynamic"

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const staff = await requireScope("compliance:read")
  const { t, when } = await getT()
  const sp = await searchParams
  const status = (SCREENING_STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status : "open"
  const qs = new URLSearchParams({ limit: "100" })
  if (sp.status !== "all") qs.set("status", status!)
  const { hits } = await apiJson<{ hits: ScreeningHitDto[] }>("GET", `/v1/admin/compliance/screening?${qs}`)
  const review = can(staff, "compliance:review")
  const current = sp.status === "all" ? "all" : status
  return (
    <div className="space-y-4">
      <Link href="/admin/compliance" className="text-xs text-ink-600">{t("bo.compliance.title")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.compliance.queue")}</h1>
      <form method="get" className="flex items-end gap-3 text-sm">
        <label className="grid gap-1">
          {t("bo.compliance.status")}
          <select name="status" defaultValue={current} className="rounded border border-line-200 bg-white px-2 py-1">
            <option value="all">{t("bo.compliance.status.all")}</option>
            {SCREENING_STATUSES.map((s) => <option key={s} value={s}>{t(`bo.compliance.status.${s}`)}</option>)}
          </select>
        </label>
        <button className="rounded bg-brand-600 px-3 py-1.5 text-white">{t("bo.ops.filter")}</button>
      </form>
      {!review && <p className="text-xs text-ink-600">{t("bo.compliance.readOnly")}</p>}
      {hits.length === 0 && <p className="text-sm text-ink-600">{t("bo.compliance.noHits")}</p>}
      <div className="space-y-2">
        {hits.map((h) => <ScreeningHitCard key={h.id} h={h} t={t} when={when} canResolve={review} orderHref={can(staff, "orders:read") ? `/ops/orders/${h.orderId}` : undefined} />)}
      </div>
    </div>
  )
}
