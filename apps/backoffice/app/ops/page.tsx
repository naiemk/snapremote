import Link from "next/link"
import { DELIVERY_STATES, FULFILLMENT_STATES } from "@snapremote/schemas"
import { getT } from "../../lib/locale"
import { requireScope } from "../../lib/auth"
import { apiJson } from "../../lib/session"
import { Badge } from "@snapremote/ui"

type FulfillmentState = (typeof FULFILLMENT_STATES)[number]
type DeliveryState = (typeof DELIVERY_STATES)[number]
type Item = {
  deliveryId: string; deliveryRef: string; orderId: string; orderRef: string; state: DeliveryState; taskState: FulfillmentState | null
  claimedBy: string | null; countryCode: string; deliveryDate: string; asap: boolean; deadlineAt: string | null; itemCount: number
}
type SP = { taskState?: string; countryCode?: string }

export default async function Board({ searchParams }: { searchParams: Promise<SP> }) {
  const staff = await requireScope("fulfillment:read")
  const { t, when } = await getT()
  const sp = await searchParams
  const qs = new URLSearchParams({ limit: "100" })
  if (sp.taskState && (FULFILLMENT_STATES as readonly string[]).includes(sp.taskState)) qs.set("taskState", sp.taskState)
  if (sp.countryCode && /^[A-Za-z]{2}$/.test(sp.countryCode)) qs.set("countryCode", sp.countryCode.toUpperCase())
  const { queue } = await apiJson<{ queue: Item[] }>("GET", `/v1/fulfillment/queue?${qs}`)
  const groups = FULFILLMENT_STATES.map((st) => ({ st, rows: queue.filter((q) => (q.taskState ?? "open") === st) })).filter((g) => g.rows.length)
  const sel = "rounded border border-line-200 bg-white px-2 py-1"
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.ops.orders")}</h1>
      <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
        <label className="grid gap-1">
          {t("bo.ops.taskState")}
          <select name="taskState" defaultValue={sp.taskState ?? ""} className={sel}>
            <option value="">{t("bo.ntf.filter.all")}</option>
            {FULFILLMENT_STATES.map((s) => <option key={s} value={s}>{t(`bo.ops.task.${s}`)}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          {t("bo.ops.country")}
          <input name="countryCode" maxLength={2} defaultValue={sp.countryCode ?? ""} className={`${sel} w-20 uppercase`} />
        </label>
        <button className="rounded bg-brand-600 px-3 py-1.5 text-white">{t("bo.ops.filter")}</button>
      </form>
      {groups.length === 0 && <p className="text-sm text-ink-600" data-testid="queue-empty">{t("bo.ops.queueEmpty")}</p>}
      {groups.map((g) => (
        <section key={g.st} className="space-y-2">
          <h2 className="text-sm font-semibold text-ink-600">{t(`bo.ops.task.${g.st}`)} ({g.rows.length})</h2>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {g.rows.map((r) => (
              <li key={r.deliveryId}>
                <Link href={`/ops/orders/${r.orderId}#${r.deliveryId}`} data-testid="queue-row" className="block rounded-lg border border-line-200 bg-white p-3 hover:bg-surface-100">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{r.deliveryRef}</span>
                    <Badge>{t(`bo.ops.state.${r.state}`)}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-ink-600">
                    {r.orderRef} · {r.countryCode} · {t("bo.ops.items", { n: r.itemCount })}
                  </div>
                  <div className="text-xs text-ink-600">
                    {r.asap && <Badge data-testid="asap-badge" className="me-1 bg-amber-100 text-amber-900">{t("bo.ops.asap")}</Badge>}{t("bo.ops.deliveryDate")} {r.deliveryDate}{r.deadlineAt ? ` · ${t("bo.ops.deadline")} ${when(r.deadlineAt)}` : ""}
                  </div>
                  {r.claimedBy && <div className="text-xs text-ink-600">{r.claimedBy === staff.id ? t("bo.ops.claimedByMe") : t("bo.ops.claimed")}</div>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
