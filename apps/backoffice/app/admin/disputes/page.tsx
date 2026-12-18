import Link from "next/link"
import { Badge, Card, CardContent, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { money, when } from "../../../lib/fmt"

export const dynamic = "force-dynamic"

export type DisputeRow = {
  id: string; providerDisputeId: string; orderNumber: string | null; currency: string; amountMinor: number; reason: string | null
  state: "open" | "evidence_submitted" | "won" | "lost" | "accepted"; responseDueAt: string | null; openedAt: string; evidenceCount: number
}

export default async function Page() {
  await requireScope("disputes:read")
  const { t } = await getT()
  const { disputes } = await apiJson<{ disputes: DisputeRow[] }>("GET", "/v1/disputes?limit=100")
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.disp.title")}</h1>
      <p className="text-sm text-ink-600">{t("bo.disp.intro")}</p>
      <Card>
        <CardContent className="overflow-x-auto pt-4">
          {disputes.length === 0 ? <p className="text-sm text-ink-600">{t("bo.disp.none")}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.disp.dispute")}</TableHead>
                  <TableHead>{t("bo.disp.order")}</TableHead>
                  <TableHead>{t("bo.disp.reason")}</TableHead>
                  <TableHead className="text-end">{t("bo.disp.amount")}</TableHead>
                  <TableHead>{t("bo.disp.due")}</TableHead>
                  <TableHead>{t("bo.disp.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {disputes.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell><Link href={`/admin/disputes/${d.id}`} className="text-brand-700 underline">{d.providerDisputeId}</Link></TableCell>
                    <TableCell>{d.orderNumber ?? "-"}</TableCell>
                    <TableCell>{d.reason ?? "-"}</TableCell>
                    <TableCell className="text-end tabular-nums">{money(d.amountMinor, d.currency)}</TableCell>
                    <TableCell>{when(d.responseDueAt)}</TableCell>
                    <TableCell><Badge>{t(`bo.disp.state.${d.state}`)}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
