import Link from "next/link"
import { notFound } from "next/navigation"
import { Card, CardContent, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { requireScope } from "../../../../lib/auth"
import { ApiError, apiJson } from "../../../../lib/session"
import { money, when } from "../../../../lib/fmt"

export const dynamic = "force-dynamic"

type Statement = {
  code: string
  name: string
  currency: string
  openingMinor: number
  closingMinor: number
  lines: { entryId: string; postedAt: string; sourceType: string; sourceId: string; memo: string | null; debitMinor: number; creditMinor: number; balanceMinor: number }[]
}

export default async function Page({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ currency?: string }> }) {
  await requireScope("ledger:read")
  const { t } = await getT()
  const { code } = await params
  const { currency } = await searchParams
  const cur = /^[A-Z]{3}$/.test(currency ?? "") ? currency! : "USD"
  if (!/^\d{4}$/.test(code)) notFound()
  let st: Statement
  try {
    st = await apiJson<Statement>("GET", `/v1/ledger/accounts/${code}/statement?currency=${cur}&limit=200`)
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound()
    throw e
  }
  return (
    <div className="space-y-4">
      <Link href="/admin/finance" className="text-sm text-brand-700 underline">{t("bo.fin.back")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.fin.statement")}: {st.code} {st.name} ({st.currency})</h1>
      <p className="text-sm text-ink-600">{t("bo.fin.opening")}: {money(st.openingMinor, st.currency)} · {t("bo.fin.closing")}: <span data-testid="closing">{money(st.closingMinor, st.currency)}</span></p>
      <Card>
        <CardContent className="overflow-x-auto py-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("bo.fin.date")}</TableHead>
                <TableHead>{t("bo.fin.source")}</TableHead>
                <TableHead>{t("bo.fin.memo")}</TableHead>
                <TableHead className="text-end">{t("bo.fin.debit")}</TableHead>
                <TableHead className="text-end">{t("bo.fin.credit")}</TableHead>
                <TableHead className="text-end">{t("bo.fin.balance")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {st.lines.map((l, i) => (
                <TableRow key={`${l.entryId}-${i}`}>
                  <TableCell>{when(l.postedAt)}</TableCell>
                  <TableCell>{l.sourceType}</TableCell>
                  <TableCell>{l.memo ?? "-"}</TableCell>
                  <TableCell className="text-end tabular-nums">{l.debitMinor ? money(l.debitMinor, st.currency) : ""}</TableCell>
                  <TableCell className="text-end tabular-nums">{l.creditMinor ? money(l.creditMinor, st.currency) : ""}</TableCell>
                  <TableCell className="text-end tabular-nums">{money(l.balanceMinor, st.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
