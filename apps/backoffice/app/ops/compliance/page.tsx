import Link from "next/link"
import type { HeldOrderDto, ScreeningHitDto } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { money } from "../../../lib/fmt"
import { ScreeningHitCard } from "../../../components/screening-hit-card"

export const dynamic = "force-dynamic"

const PAGE = 20

/** Read-only compliance view for ops: orders held by an open screening hit, and the hits themselves. No resolve action here. */
export default async function Page({ searchParams }: { searchParams: Promise<{ hp?: string }> }) {
  const staff = await requireScope("compliance:read")
  const { t, when } = await getT()
  const hp = Math.max(0, Number.parseInt((await searchParams).hp ?? "0", 10) || 0)
  const [{ hits }, { orders }] = await Promise.all([
    apiJson<{ hits: ScreeningHitDto[] }>("GET", "/v1/admin/compliance/screening?status=open&limit=200"),
    apiJson<{ orders: HeldOrderDto[] }>("GET", `/v1/admin/compliance/held-orders?limit=${PAGE + 1}&offset=${hp * PAGE}`),
  ])
  const link = can(staff, "orders:read")
  const rows = orders.slice(0, PAGE)
  const hasNext = orders.length > PAGE
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.compliance.title")}</h1>
      <p className="text-xs text-ink-600">{t("bo.compliance.readOnly")}</p>
      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.heldOrders")}</h2>
        {rows.length === 0 && <p className="text-sm text-ink-600">{t("bo.compliance.noHeld")}</p>}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-start text-xs text-ink-600">
                  <th className="p-2 text-start">{t("bo.compliance.order")}</th>
                  <th className="p-2 text-start">{t("bo.care.buyer")}</th>
                  <th className="p-2 text-start">{t("bo.fin.total")}</th>
                  <th className="p-2 text-start">{t("bo.compliance.status")}</th>
                  <th className="p-2 text-start">{t("bo.compliance.created")}</th>
                  <th className="p-2 text-start">{t("bo.compliance.hits")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.orderId} data-testid="held-order" className="border-t border-line-200">
                    <td className="p-2">{link ? <Link href={`/ops/orders/${o.orderId}`} className="font-medium underline">{o.orderRef}</Link> : <span className="font-medium">{o.orderRef}</span>}</td>
                    <td className="p-2">{o.buyerEmail}</td>
                    <td className="p-2">{o.totalMinor == null ? "-" : money(o.totalMinor, o.currency)}</td>
                    <td className="p-2">{o.state}</td>
                    <td className="p-2">{when(o.createdAt)}</td>
                    <td className="p-2">{o.openHitCount} {t("bo.compliance.hitCount")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(hp > 0 || hasNext) && (
          <nav className="flex gap-3 text-sm">
            {hp > 0 && <Link href={`/ops/compliance?hp=${hp - 1}`} className="underline">{t("bo.wallet.prev")}</Link>}
            {hasNext && <Link href={`/ops/compliance?hp=${hp + 1}`} className="underline">{t("bo.wallet.next")}</Link>}
          </nav>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.openHits")}</h2>
        {hits.map((h) => <ScreeningHitCard key={h.id} h={h} t={t} when={when} canResolve={false} orderHref={link ? `/ops/orders/${h.orderId}` : undefined} />)}
      </section>
    </div>
  )
}
