import Link from "next/link"
import { Badge, Card, CardContent, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { money } from "../../../lib/fmt"
import { CfoDashboard, type DashQuery } from "./dashboard"

export const dynamic = "force-dynamic"

type Tb = {
  asOf: string
  accounts: { code: string; name: string; type: string; currency: string; debitMinor: number; creditMinor: number }[]
  totals: { currency: string; debitMinor: number; creditMinor: number; balanced: boolean }[]
}

export default async function Page({ searchParams }: { searchParams: Promise<DashQuery> }) {
  await requireScope("ledger:read", "finance:read")
  const q = await searchParams
  const { t, when } = await getT()
  const tb = await apiJson<Tb>("GET", "/v1/ledger/trial-balance")
  const currencies = [...new Set([...tb.totals.map((x) => x.currency), ...tb.accounts.map((a) => a.currency)])].sort()
  return (
    <div className="space-y-4">
      <CfoDashboard q={q} t={t as unknown as (k: string) => string} />
      <h1 className="text-xl font-semibold">{t("bo.fin.title")}</h1>
      <div className="flex flex-wrap gap-4">
        <Link data-testid="cfo-daily-link" className="text-sm text-brand-700 underline" href="/admin/finance/daily">{t("bo.fin.daily.link")}</Link>
        <Link data-testid="fin-recon-link" className="text-sm text-brand-700 underline" href="/admin/finance/reconciliation">{t("bo.fin.recon.link")}</Link>
        <Link data-testid="fin-period-link" className="text-sm text-brand-700 underline" href="/admin/finance/periods">{t("bo.fin.period.link")}</Link>
        <Link data-testid="fin-manual-link" className="text-sm text-brand-700 underline" href="/admin/finance/manual-entries">{t("bo.fin.manual.link")}</Link>
      </div>
      <p className="text-sm text-ink-600">{t("bo.fin.asOf")} {when(tb.asOf)}</p>
      {currencies.length === 0 && <p className="text-sm text-ink-600">{t("bo.fin.empty")}</p>}
      {currencies.map((cur) => {
        const tot = tb.totals.find((x) => x.currency === cur)
        const rows = tb.accounts.filter((a) => a.currency === cur)
        return (
          <Card key={cur} data-testid="tb-currency" data-currency={cur}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {cur}
                {tot && (
                  <Badge data-testid="tb-badge" data-state={tot.balanced ? "balanced" : "unbalanced"} className={tot.balanced ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}>
                    {t(tot.balanced ? "bo.fin.balanced" : "bo.fin.unbalanced")}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("bo.fin.code")}</TableHead>
                    <TableHead>{t("bo.fin.name")}</TableHead>
                    <TableHead>{t("bo.fin.type")}</TableHead>
                    <TableHead className="text-end">{t("bo.fin.debit")}</TableHead>
                    <TableHead className="text-end">{t("bo.fin.credit")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((a) => (
                    <TableRow key={a.code}>
                      <TableCell><Link className="text-brand-700 underline" href={`/admin/finance/${a.code}?currency=${cur}`}>{a.code}</Link></TableCell>
                      <TableCell>{a.name}</TableCell>
                      <TableCell>{a.type}</TableCell>
                      <TableCell className="text-end tabular-nums">{money(a.debitMinor, cur)}</TableCell>
                      <TableCell className="text-end tabular-nums">{money(a.creditMinor, cur)}</TableCell>
                    </TableRow>
                  ))}
                  {tot && (
                    <TableRow className="font-semibold">
                      <TableCell colSpan={3}>{t("bo.fin.total")}</TableCell>
                      <TableCell className="text-end tabular-nums">{money(tot.debitMinor, cur)}</TableCell>
                      <TableCell className="text-end tabular-nums">{money(tot.creditMinor, cur)}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
