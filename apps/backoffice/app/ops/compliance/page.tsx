import Link from "next/link"
import type { ScreeningHitDto } from "@snapremote/schemas"
import { Card, CardContent } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ScreeningHitCard } from "../../../components/screening-hit-card"

export const dynamic = "force-dynamic"

/** Read-only compliance view for ops: orders held by an open screening hit, and the hits themselves. No resolve action here. */
export default async function Page() {
  const staff = await requireScope("compliance:read")
  const { t } = await getT()
  const { hits } = await apiJson<{ hits: ScreeningHitDto[] }>("GET", "/v1/admin/compliance/screening?status=open&limit=200")
  const link = can(staff, "orders:read")
  const held = new Map<string, { ref: string; count: number }>()
  for (const h of hits) held.set(h.orderId, { ref: h.orderRef ?? h.orderId, count: (held.get(h.orderId)?.count ?? 0) + 1 })
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.compliance.title")}</h1>
      <p className="text-xs text-ink-600">{t("bo.compliance.readOnly")}</p>
      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.heldOrders")}</h2>
        {held.size === 0 && <p className="text-sm text-ink-600">{t("bo.compliance.noHeld")}</p>}
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {[...held].map(([id, o]) => (
            <li key={id} data-testid="held-order">
              <Card>
                <CardContent className="flex justify-between gap-2 py-3 text-sm">
                  {link ? <Link href={`/ops/orders/${id}`} className="font-medium underline">{o.ref}</Link> : <span className="font-medium">{o.ref}</span>}
                  <span className="text-xs text-ink-600">{o.count} {t("bo.compliance.hitCount")}</span>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.openHits")}</h2>
        {hits.map((h) => <ScreeningHitCard key={h.id} h={h} t={t} canResolve={false} orderHref={link ? `/ops/orders/${h.orderId}` : undefined} />)}
      </section>
    </div>
  )
}
