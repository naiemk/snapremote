import Link from "next/link"
import { ORDER_STATES } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { money } from "../../../lib/fmt"

type Row = { id: string; ref: string; state: (typeof ORDER_STATES)[number]; currency: string; totalMinor: number; placedAt: string | null; createdAt: string }

export default async function Orders({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  await requireScope("orders:read")
  const { t, when } = await getT()
  const sp = await searchParams
  const qs = new URLSearchParams({ limit: "100" })
  if (sp.state && (ORDER_STATES as readonly string[]).includes(sp.state)) qs.set("state", sp.state)
  const { orders } = await apiJson<{ orders: Row[] }>("GET", `/v1/ops/orders?${qs}`)
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.ops.orderList")}</h1>
      <form method="get" className="flex items-end gap-3 text-sm">
        <label className="grid gap-1">
          {t("bo.ops.orderState")}
          <select name="state" defaultValue={sp.state ?? ""} className="rounded border border-line-200 bg-white px-2 py-1">
            <option value="">{t("bo.ntf.filter.all")}</option>
            {ORDER_STATES.map((s) => <option key={s} value={s}>{t(`bo.ops.order.${s}`)}</option>)}
          </select>
        </label>
        <button className="rounded bg-brand-600 px-3 py-1.5 text-white">{t("bo.ops.filter")}</button>
      </form>
      {orders.length === 0 && <p className="text-sm text-ink-600">{t("bo.ops.noOrders")}</p>}
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {orders.map((o) => (
          <li key={o.id}>
            <Link href={`/ops/orders/${o.id}`} className="block rounded-lg border border-line-200 bg-white p-3 hover:bg-surface-100">
              <div className="flex justify-between gap-2"><span className="font-medium">{o.ref}</span><span className="text-sm">{money(o.totalMinor, o.currency)}</span></div>
              <div className="text-xs text-ink-600">{t(`bo.ops.order.${o.state}`)} · {when(o.placedAt ?? o.createdAt)}</div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
