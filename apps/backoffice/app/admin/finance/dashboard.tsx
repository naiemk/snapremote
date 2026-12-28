import { Card, CardContent, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { apiJson } from "../../../lib/session"
import { money } from "../../../lib/fmt"

type Tile = { key: string; kind: "money" | "count" | "percent_bps"; value: number; compare: number | null; delta: number | null; deltaBps: number | null; sparkline: { date: string; value: number }[] }
type Sku = { sku: string; productSlug: string; units: number; revenueMinor: number; cogsMinor: number; grossProfitMinor: number; gmBps: number }
type Dash = {
  period: string
  currency: string
  from: string
  to: string
  compare: { mode: string; from: string; to: string } | null
  tiles: Tile[]
  disputesTracked: boolean
  weekly: { weekStart: string; revenueMinor: number; cogsMinor: number; grossMarginMinor: number; gmBps: number }[]
  waterfall: { orders: number; steps: { key: string; amountMinor: number }[]; contributionMinor: number }
  cashByAccount: { code: string; name: string; balanceMinor: number; heldAtProcessor: boolean }[]
  marginByCategory: { category?: string; name?: string; slug?: string; revenueMinor: number; cogsMinor: number; grossProfitMinor: number; gmBps: number }[]
  topSkus: Sku[]
  bottomSkus: Sku[]
  deferredAgeing: { bucket: string; deliveries: number; amountMinor: number }[]
}
type T = (k: string) => string
export type DashQuery = { period?: string; from?: string; to?: string; compare?: string; currency?: string }

const PERIODS = ["today", "wtd", "mtd", "qtd", "ytd", "custom"]
const COMPARES = ["previous", "last_year", "none"]
const REPORTS: [string, string][] = [["trial_balance", "trialBalance"], ["pnl_by_month", "pnl"], ["sales_register", "sales"], ["wallet_liability", "wallet"], ["balance_sheet", "balanceSheet"]]

const fmtTile = (t: Tile, cur: string, v: number) => (t.kind === "money" ? money(v, cur) : t.kind === "percent_bps" ? `${(v / 100).toFixed(1)}%` : String(v))

function Spark({ pts }: { pts: { value: number }[] }) {
  if (pts.length < 2) return null
  const vs = pts.map((p) => p.value)
  const lo = Math.min(...vs)
  const hi = Math.max(...vs)
  const span = hi - lo || 1
  const d = pts.map((p, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * 100).toFixed(1)},${(22 - ((p.value - lo) / span) * 20).toFixed(1)}`).join(" ")
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full text-brand-700" aria-hidden="true" data-testid="spark">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Bars({ data, cur, label }: { data: { label: string; value: number }[]; cur: string; label: string }) {
  const max = Math.max(1, ...data.map((d) => Math.abs(d.value)))
  return (
    <ul className="space-y-1" aria-label={label}>
      {data.map((d) => (
        <li key={d.label} className="flex items-center gap-2 text-xs">
          <span className="w-28 shrink-0 truncate">{d.label}</span>
          <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="h-2 flex-1" aria-hidden="true">
            <rect x="0" y="0" width={(Math.abs(d.value) / max) * 100} height="8" className={d.value < 0 ? "fill-red-500" : "fill-brand-700"} />
          </svg>
          <span className="w-28 shrink-0 text-end tabular-nums">{money(d.value, cur)}</span>
        </li>
      ))}
    </ul>
  )
}

function Skus({ rows, cur, t }: { rows: Sku[]; cur: string; t: T }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>SKU</TableHead>
          <TableHead className="text-end">{t("bo.fin.dash.units")}</TableHead>
          <TableHead className="text-end">{t("bo.fin.dash.revenue")}</TableHead>
          <TableHead className="text-end">{t("bo.fin.dash.grossProfit")}</TableHead>
          <TableHead className="text-end">GM%</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((s) => (
          <TableRow key={s.sku}>
            <TableCell>{s.sku}</TableCell>
            <TableCell className="text-end tabular-nums">{s.units}</TableCell>
            <TableCell className="text-end tabular-nums">{money(s.revenueMinor, cur)}</TableCell>
            <TableCell className="text-end tabular-nums">{money(s.grossProfitMinor, cur)}</TableCell>
            <TableCell className="text-end tabular-nums">{(s.gmBps / 100).toFixed(1)}%</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export async function CfoDashboard({ q, t }: { q: DashQuery; t: T }) {
  const period = PERIODS.includes(q.period ?? "") ? q.period! : "mtd"
  const compare = COMPARES.includes(q.compare ?? "") ? q.compare! : "previous"
  const currency = /^[A-Z]{3}$/.test(q.currency ?? "") ? q.currency! : "EUR"
  const p = new URLSearchParams({ period, compare, currency })
  if (period === "custom" && q.from && q.to) {
    p.set("from", q.from)
    p.set("to", q.to)
  }
  const d = await apiJson<Dash>("GET", `/v1/finance/dashboard?${p}`)
  const ex = new URLSearchParams({ currency })
  if (period === "custom" || q.from) {
    ex.set("from", d.from)
    ex.set("to", d.to)
  }
  const sel = "block min-h-11 rounded border px-2"
  return (
    <section className="space-y-4" data-testid="cfo-dashboard">
      <h2 className="text-lg font-semibold">{t("bo.fin.dash.title")}</h2>
      <form method="get" className="flex flex-wrap items-end gap-3" data-testid="dash-filters">
        <label className="text-sm">{t("bo.fin.dash.period")}
          <select name="period" defaultValue={period} className={sel}>{PERIODS.map((x) => <option key={x} value={x}>{t(`bo.fin.dash.p.${x}`)}</option>)}</select>
        </label>
        <label className="text-sm">{t("bo.fin.daily.from")}<input type="date" name="from" defaultValue={d.from} className={sel} /></label>
        <label className="text-sm">{t("bo.fin.daily.to")}<input type="date" name="to" defaultValue={d.to} className={sel} /></label>
        <label className="text-sm">{t("bo.fin.dash.compare")}
          <select name="compare" defaultValue={compare} className={sel}>{COMPARES.map((x) => <option key={x} value={x}>{t(`bo.fin.dash.c.${x}`)}</option>)}</select>
        </label>
        <label className="text-sm">{t("bo.fin.dash.currency")}
          <select name="currency" defaultValue={currency} className={sel} data-testid="dash-currency">{[...new Set(["EUR", "USD", currency])].map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </label>
        <button type="submit" className="min-h-11 rounded bg-brand-700 px-4 text-white">{t("bo.fin.daily.apply")}</button>
      </form>
      <p className="text-xs text-ink-600" data-testid="dash-range">{d.from} - {d.to}{d.compare ? ` (${t("bo.fin.dash.vs")} ${d.compare.from} - ${d.compare.to})` : ""}</p>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="dash-tiles">
        {d.tiles.map((x) => {
          const delta = x.kind === "percent_bps" ? (x.delta === null ? null : `${x.delta >= 0 ? "+" : ""}${(x.delta / 100).toFixed(1)} pp`) : x.delta === null ? null : `${x.delta >= 0 ? "+" : ""}${fmtTile(x, d.currency, x.delta)}`
          return (
            <div key={x.key} className="rounded border p-3" data-testid={`tile-${x.key}`}>
              <div className="text-xs text-ink-600">{t(`bo.fin.dash.tile.${x.key}`)}</div>
              <div className="text-lg font-semibold tabular-nums">{fmtTile(x, d.currency, x.value)}</div>
              {x.compare !== null && <div className="text-xs text-ink-600 tabular-nums">{fmtTile(x, d.currency, x.compare)} {delta && <span className={x.delta! < 0 ? "text-red-700" : "text-green-700"}>{delta}{x.deltaBps !== null ? ` (${(x.deltaBps / 100).toFixed(1)}%)` : ""}</span>}</div>}
              {x.key === "open_disputes" && !d.disputesTracked && <div className="text-xs text-ink-600">{t("bo.fin.dash.disputesNote")}</div>}
              <Spark pts={x.sparkline} />
            </div>
          )
        })}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Card><CardHeader><CardTitle>{t("bo.fin.dash.weekly")}</CardTitle></CardHeader><CardContent data-testid="dash-weekly">
          <Bars cur={d.currency} label={t("bo.fin.dash.weekly")} data={d.weekly.map((w) => ({ label: `${w.weekStart} (${(w.gmBps / 100).toFixed(0)}%)`, value: w.revenueMinor }))} />
        </CardContent></Card>
        <Card><CardHeader><CardTitle>{t("bo.fin.dash.waterfall")}</CardTitle></CardHeader><CardContent data-testid="dash-waterfall">
          <Bars cur={d.currency} label={t("bo.fin.dash.waterfall")} data={[...d.waterfall.steps.map((s) => ({ label: t(`bo.fin.dash.w.${s.key}`), value: s.amountMinor })), { label: t("bo.fin.dash.contribution"), value: d.waterfall.contributionMinor }]} />
        </CardContent></Card>
        <Card><CardHeader><CardTitle>{t("bo.fin.dash.cash")}</CardTitle></CardHeader><CardContent data-testid="dash-cash">
          <Bars cur={d.currency} label={t("bo.fin.dash.cash")} data={d.cashByAccount.map((c) => ({ label: `${c.code} ${c.name}${c.heldAtProcessor ? " *" : ""}`, value: c.balanceMinor }))} />
        </CardContent></Card>
      </div>

      <Card><CardHeader><CardTitle>{t("bo.fin.dash.categories")}</CardTitle></CardHeader><CardContent className="overflow-x-auto" data-testid="dash-categories">
        <Table><TableHeader><TableRow>
          <TableHead>{t("bo.fin.name")}</TableHead><TableHead className="text-end">{t("bo.fin.dash.revenue")}</TableHead><TableHead className="text-end">{t("bo.fin.dash.grossProfit")}</TableHead><TableHead className="text-end">GM%</TableHead>
        </TableRow></TableHeader><TableBody>
          {d.marginByCategory.map((c, i) => (
            <TableRow key={i}><TableCell>{c.category ?? c.name ?? c.slug}</TableCell><TableCell className="text-end tabular-nums">{money(c.revenueMinor, d.currency)}</TableCell><TableCell className="text-end tabular-nums">{money(c.grossProfitMinor, d.currency)}</TableCell><TableCell className="text-end tabular-nums">{(c.gmBps / 100).toFixed(1)}%</TableCell></TableRow>
          ))}
        </TableBody></Table>
      </CardContent></Card>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>{t("bo.fin.dash.top")}</CardTitle></CardHeader><CardContent className="overflow-x-auto" data-testid="dash-top"><Skus rows={d.topSkus} cur={d.currency} t={t} /></CardContent></Card>
        <Card><CardHeader><CardTitle>{t("bo.fin.dash.bottom")}</CardTitle></CardHeader><CardContent className="overflow-x-auto" data-testid="dash-bottom"><Skus rows={d.bottomSkus} cur={d.currency} t={t} /></CardContent></Card>
      </div>
      <Card><CardHeader><CardTitle>{t("bo.fin.dash.ageing")}</CardTitle></CardHeader><CardContent className="overflow-x-auto" data-testid="dash-ageing">
        <Table><TableHeader><TableRow><TableHead>{t("bo.fin.dash.days")}</TableHead><TableHead className="text-end">{t("bo.fin.dash.deliveries")}</TableHead><TableHead className="text-end">{t("bo.fin.dash.revenue")}</TableHead></TableRow></TableHeader><TableBody>
          {d.deferredAgeing.map((a) => (
            <TableRow key={a.bucket}><TableCell>{a.bucket}</TableCell><TableCell className="text-end tabular-nums">{a.deliveries}</TableCell><TableCell className="text-end tabular-nums">{money(a.amountMinor, d.currency)}</TableCell></TableRow>
          ))}
        </TableBody></Table>
      </CardContent></Card>

      <div className="flex flex-wrap gap-2" data-testid="dash-exports">
        {REPORTS.map(([r, k]) => (
          <a key={r} data-testid={`export-${r}`} href={`/admin/finance/export/${r}?${ex}`} className="inline-flex min-h-11 items-center rounded border px-3 text-sm text-brand-700">{t("bo.fin.dash.download")} {t(`bo.fin.dash.r.${k}`)}</a>
        ))}
      </div>
    </section>
  )
}
