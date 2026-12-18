import Link from "next/link"
import { CARE_STATUSES, type OpsCareIssueSummary } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { when } from "../../../lib/fmt"

export default async function Care({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireScope("care:read")
  const { t } = await getT()
  const sp = await searchParams
  const qs = new URLSearchParams({ limit: "100" })
  if (sp.status && (CARE_STATUSES as readonly string[]).includes(sp.status)) qs.set("status", sp.status)
  const { issues } = await apiJson<{ issues: OpsCareIssueSummary[] }>("GET", `/v1/ops/care/issues?${qs}`)
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.care.title")}</h1>
      <nav className="flex flex-wrap gap-2 text-sm">
        {[["", t("bo.ntf.filter.all")], ...CARE_STATUSES.map((x) => [x, t(`bo.care.status.${x}`)])].map(([v, l]) => (
          <Link key={v} href={v ? `/ops/care?status=${v}` : "/ops/care"} className={`min-h-11 rounded-full border px-3 py-2 ${(sp.status ?? "") === v ? "border-brand-600 bg-brand-50" : "border-line-200 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      {issues.length === 0 && <p className="text-sm text-ink-600">{t("bo.care.empty")}</p>}
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {issues.map((i) => (
          <li key={i.id}>
            <Link href={`/ops/care/${i.id}`} className="block rounded-lg border border-line-200 bg-white p-3 hover:bg-surface-100">
              <div className="flex justify-between gap-2"><span className="font-medium">{i.ref}</span><span className="text-xs">{t(`bo.care.status.${i.status}`)}</span></div>
              <div className="line-clamp-2 text-sm">{i.subject}</div>
              <div className="text-xs text-ink-600">{t(`bo.care.cat.${i.category}`)} · {i.orderRef}{i.deliveryRef ? ` · ${i.deliveryRef}` : ""} · {when(i.createdAt)}</div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
