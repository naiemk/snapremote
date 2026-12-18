import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { requireScope } from "../../../../lib/auth"
import { ApiError, apiJson } from "../../../../lib/session"
import { money } from "../../../../lib/fmt"

export const dynamic = "force-dynamic"

type Figures = {
  grossSalesMinor: number
  refundsMinor: number
  refundsBeforeDeliveryMinor: number
  netRevenueMinor: number
  orders: number
  aovMinor: number
  cashInMinor: number
  cashInByRail: { rail: string; amountMinor: number; payments: number }[]
  paymentFeesMinor: number
}
type Report = {
  from: string
  to: string
  currencies: { currency: string; totals: Figures; openingDeferredRevenueMinor: number; closingDeferredRevenueMinor: number; days: (Figures & { date: string; deferredRevenueMinor: number })[] }[]
  refundsPending: { currency: string; count: number; amountMinor: number }[]
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const DATE = /^\d{4}-\d{2}-\d{2}$/

export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await requireScope("ledger:read")
  const { t } = await getT()
  const q = await searchParams
  const today = new Date()
  const to = DATE.test(q.to ?? "") ? q.to! : ymd(today)
  const from = DATE.test(q.from ?? "") ? q.from! : ymd(new Date(today.getTime() - 6 * 86_400_000))
  let rep: Report | null = null
  let bad = false
  try {
    rep = await apiJson<Report>("GET", `/v1/ledger/cfo-daily?from=${from}&to=${to}`)
  } catch (e) {
    if (e instanceof ApiError && e.status === 400) bad = true
    else throw e
  }
  return (
    <div className="space-y-4">
      <Link href="/admin/finance" className="text-sm text-brand-700 underline">{t("bo.fin.back")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.fin.daily.title")}</h1>
      <form method="get" className="flex flex-wrap items-end gap-3" data-testid="cfo-range">
        <label className="text-sm">{t("bo.fin.daily.from")}<input type="date" name="from" defaultValue={from} className="block min-h-11 rounded border px-2" /></label>
        <label className="text-sm">{t("bo.fin.daily.to")}<input type="date" name="to" defaultValue={to} className="block min-h-11 rounded border px-2" /></label>
        <button type="submit" className="min-h-11 rounded bg-brand-700 px-4 text-white">{t("bo.fin.daily.apply")}</button>
      </form>
      <p className="text-xs text-ink-600">{t("bo.fin.daily.recognised")}</p>
      {bad && <p role="alert" data-testid="cfo-bad-range" className="text-sm text-red-700">{t("bo.fin.daily.badRange")}</p>}
      {rep && rep.currencies.length === 0 && <p data-testid="cfo-empty" className="text-sm text-ink-600">{t("bo.fin.daily.empty")}</p>}
      {rep?.currencies.map((c) => {
        const row = (label: string, v: string, id: string) => (
          <div className="rounded border p-3" data-testid={`cfo-${id}`}>
            <div className="text-xs text-ink-600">{label}</div>
            <div className="text-lg font-semibold tabular-nums">{v}</div>
          </div>
        )
        const m = (n: number) => money(n, c.currency)
        const tot = c.totals
        return (
          <Card key={c.currency} data-testid="cfo-currency" data-currency={c.currency}>
            <CardHeader><CardTitle>{c.currency}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {row(t("bo.fin.daily.gross"), m(tot.grossSalesMinor), "gross")}
                {row(t("bo.fin.daily.refunds"), m(tot.refundsMinor), "refunds")}
                {row(t("bo.fin.daily.net"), m(tot.netRevenueMinor), "net")}
                {row(t("bo.fin.daily.orders"), String(tot.orders), "orders")}
                {row(t("bo.fin.daily.aov"), m(tot.aovMinor), "aov")}
                {row(t("bo.fin.daily.cashIn"), m(tot.cashInMinor), "cash")}
                {row(t("bo.fin.daily.fees"), m(tot.paymentFeesMinor), "fees")}
                {row(t("bo.fin.daily.deferred"), m(c.closingDeferredRevenueMinor), "deferred")}
              </div>
              <p className="text-sm" data-testid="cfo-rails">
                {t("bo.fin.daily.rails")}: {tot.cashInByRail.length === 0 ? t("bo.fin.daily.none") : tot.cashInByRail.map((r) => `${r.rail} ${m(r.amountMinor)} (${r.payments})`).join(", ")}
              </p>
              <p className="text-sm" data-testid="cfo-refunds-before">{t("bo.fin.daily.refundsBefore")}: {m(tot.refundsBeforeDeliveryMinor)}</p>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("bo.fin.daily.date")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.gross")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.refunds")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.net")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.orders")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.aov")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.cashIn")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.fees")}</TableHead>
                      <TableHead className="text-end">{t("bo.fin.daily.deferred")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {c.days.map((d) => (
                      <TableRow key={d.date} data-testid="cfo-day" data-date={d.date}>
                        <TableCell>{d.date}</TableCell>
                        <TableCell className="text-end tabular-nums">{m(d.grossSalesMinor)}</TableCell>
                        <TableCell className="text-end tabular-nums">{m(d.refundsMinor)}</TableCell>
                        <TableCell className="text-end tabular-nums">{m(d.netRevenueMinor)}</TableCell>
                        <TableCell className="text-end tabular-nums">{d.orders}</TableCell>
                        <TableCell className="text-end tabular-nums">{m(d.aovMinor)}</TableCell>
                        <TableCell className="text-end tabular-nums">{m(d.cashInMinor)}</TableCell>
                        <TableCell className="text-end tabular-nums">{m(d.paymentFeesMinor)}</TableCell>
                        <TableCell className="text-end tabular-nums">{m(d.deferredRevenueMinor)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        )
      })}
      {rep && (
        <Card data-testid="cfo-pending">
          <CardHeader><CardTitle>{t("bo.fin.daily.pending")}</CardTitle></CardHeader>
          <CardContent className="text-sm">
            {rep.refundsPending.length === 0 ? t("bo.fin.daily.none") : rep.refundsPending.map((p) => <div key={p.currency} data-currency={p.currency}>{p.currency}: {p.count} / {money(p.amountMinor, p.currency)}</div>)}
            <p className="mt-2 text-xs text-ink-600">{t("bo.fin.daily.pendingNote")}</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
