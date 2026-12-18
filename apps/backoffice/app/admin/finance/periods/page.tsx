import Link from "next/link"
import { randomUUID } from "node:crypto"
import { Card, CardContent, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { when } from "../../../../lib/fmt"
import { ActionForm } from "../../../../components/action-form"
import { closePeriod } from "./actions"

export const dynamic = "force-dynamic"

export default async function Page() {
  const staff = await requireScope("ledger:read")
  const { t } = await getT()
  const { periods } = await apiJson<{ periods: { id: string; periodEnd: string; note: string | null; createdAt: string }[] }>("GET", "/v1/ledger/periods")
  return (
    <div className="space-y-4">
      <Link href="/admin/finance" className="text-sm text-brand-700 underline">{t("bo.fin.back")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.fin.period.title")}</h1>
      <p className="text-sm text-ink-600">{t("bo.fin.period.intro")}</p>
      {can(staff, "ledger:close") && (
        <Card>
          <CardHeader><CardTitle>{t("bo.fin.period.close")}</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={closePeriod} submit={t("bo.fin.period.closeSubmit")} confirm={t("bo.fin.period.confirm")}>
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
              <label className="text-sm">{t("bo.fin.period.end")}<input type="date" name="periodEnd" required className="block min-h-11 rounded border px-2" /></label>
              <label className="text-sm">{t("bo.fin.period.note")}<input name="note" maxLength={500} className="block min-h-11 rounded border px-2" /></label>
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>{t("bo.fin.period.closed")}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {periods.length === 0 ? <p className="text-sm text-ink-600">{t("bo.fin.period.none")}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.fin.period.end")}</TableHead>
                  <TableHead>{t("bo.fin.period.note")}</TableHead>
                  <TableHead>{t("bo.fin.period.closedAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {periods.map((p) => (
                  <TableRow key={p.id} data-testid="period-row">
                    <TableCell>{p.periodEnd}</TableCell>
                    <TableCell>{p.note ?? ""}</TableCell>
                    <TableCell>{when(p.createdAt)}</TableCell>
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
