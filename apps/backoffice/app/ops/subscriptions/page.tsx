import Link from "next/link"
import { SUBSCRIPTION_STATUSES, type OpsSubscriptionDto } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { ActionForm } from "../../../components/action-form"
import { resumeSubscription } from "./actions"
import { apiJson } from "../../../lib/session"

export default async function Subscriptions({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const staff = await requireScope("orders:read")
  const { t } = await getT()
  const sp = await searchParams
  const qs = new URLSearchParams({ limit: "100" })
  if (sp.status && (SUBSCRIPTION_STATUSES as readonly string[]).includes(sp.status)) qs.set("status", sp.status)
  const { subscriptions } = await apiJson<{ subscriptions: OpsSubscriptionDto[] }>("GET", `/v1/ops/subscriptions?${qs}`)
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.sub.title")}</h1>
      <nav className="flex flex-wrap gap-2 text-sm">
        {[["", t("bo.ntf.filter.all")], ...SUBSCRIPTION_STATUSES.map((x) => [x, t(`bo.sub.status.${x}`)])].map(([v, l]) => (
          <Link key={v} href={v ? `/ops/subscriptions?status=${v}` : "/ops/subscriptions"} className={`min-h-11 rounded-full border px-3 py-2 ${(sp.status ?? "") === v ? "border-brand-600 bg-brand-50" : "border-line-200 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      {subscriptions.length === 0 && <p className="text-sm text-ink-600">{t("bo.sub.empty")}</p>}
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" data-testid="ops-subscriptions">
        {subscriptions.map((s) => (
          <li key={s.id} className="rounded-lg border border-line-200 bg-white p-3 text-sm">
            <div className="flex justify-between gap-2"><span className="font-medium">{s.recipientName}</span><span className="text-xs">{t(`bo.sub.status.${s.status}`)}</span></div>
            <div className="text-xs text-ink-600">{s.userEmail} · {t(`bo.sub.cadence.${s.cadence}`)} · {t("bo.sub.next")}: {s.nextDate}</div>
            <div className="text-xs text-ink-600">{s.items.map((i) => `${i.qty} x ${i.name}`).join(", ")}</div>
            {s.status === "paused" && can(staff, "orders:write") && (
              <ActionForm action={resumeSubscription} submit={t("bo.sub.resume")}>
                <input type="hidden" name="id" value={s.id} />
              </ActionForm>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
