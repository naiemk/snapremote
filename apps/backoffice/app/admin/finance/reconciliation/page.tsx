import Link from "next/link"
import { randomUUID } from "node:crypto"
import { Badge, Card, CardContent, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { ActionForm } from "../../../../components/action-form"
import { runNow } from "./actions"
import type { RECONCILIATION_CHECKS } from "@snapremote/schemas"

export const dynamic = "force-dynamic"

type Check = { check: (typeof RECONCILIATION_CHECKS)[number]; currency: string; expectedMinor: number; actualMinor: number; diffMinor: number; ok: boolean; status?: "ok" | "mismatch" | "skipped"; detail: Record<string, unknown> }
type Run = { id: string; status: "ok" | "mismatch"; trigger: "cron" | "manual"; mismatches: number; createdAt: string; checks?: Check[] }

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string; currency?: string }> }) {
  const staff = await requireScope("ledger:read")
  const { t, when } = await getT()
  const q = await searchParams
  const list = await apiJson<{ runs: Run[] }>("GET", "/v1/ledger/reconciliation/runs?limit=30")
  const detail = q.run && /^[0-9a-f-]{36}$/.test(q.run) ? await apiJson<Run>("GET", `/v1/ledger/reconciliation/runs/${q.run}`) : null
  const curs = detail ? [...new Set((detail.checks ?? []).map((c) => c.currency))].sort() : []
  const cur = q.currency && curs.includes(q.currency) ? q.currency : null
  return (
    <div className="space-y-4">
      <Link href="/admin/finance" className="text-sm text-brand-700 underline">{t("bo.fin.back")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.fin.recon.title")}</h1>
      <p className="text-sm text-ink-600">{t("bo.fin.recon.intro")}</p>
      {can(staff, "ledger:write") && (
        <ActionForm action={runNow} submit={t("bo.fin.recon.runNow")}>
          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
        </ActionForm>
      )}
      <Card>
        <CardHeader><CardTitle>{t("bo.fin.recon.runs")}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {list.runs.length === 0 ? <p className="text-sm text-ink-600" data-testid="recon-empty">{t("bo.fin.recon.empty")}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.fin.date")}</TableHead>
                  <TableHead>{t("bo.fin.recon.status")}</TableHead>
                  <TableHead>{t("bo.fin.recon.trigger")}</TableHead>
                  <TableHead className="text-end">{t("bo.fin.recon.mismatches")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.runs.map((r) => (
                  <TableRow key={r.id} data-testid="recon-run" data-status={r.status}>
                    <TableCell><Link className="text-brand-700 underline" href={`/admin/finance/reconciliation?run=${r.id}`}>{when(r.createdAt)}</Link></TableCell>
                    <TableCell><Badge>{t(`bo.fin.recon.status.${r.status}`)}</Badge></TableCell>
                    <TableCell>{t(`bo.fin.recon.trigger.${r.trigger}`)}</TableCell>
                    <TableCell className="text-end tabular-nums">{r.mismatches}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {detail && (
        <Card data-testid="recon-detail">
          <CardHeader><CardTitle>{t("bo.fin.recon.detail")}: {when(detail.createdAt)}</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <form method="get" className="mb-2 flex items-end gap-2" data-testid="recon-currency-filter">
              <input type="hidden" name="run" value={detail.id} />
              <label className="text-sm">{t("bo.fin.recon.currency")}
                <select name="currency" defaultValue={cur ?? ""} className="block min-h-11 rounded border px-2">
                  <option value="">*</option>
                  {curs.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <button type="submit" className="min-h-11 rounded bg-brand-700 px-4 text-white">{t("bo.fin.daily.apply")}</button>
            </form>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.fin.recon.check")}</TableHead>
                  <TableHead>{t("bo.fin.recon.currency")}</TableHead>
                  <TableHead className="text-end">{t("bo.fin.recon.expected")}</TableHead>
                  <TableHead className="text-end">{t("bo.fin.recon.actual")}</TableHead>
                  <TableHead className="text-end">{t("bo.fin.recon.diff")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(detail.checks ?? []).filter((c) => !cur || c.currency === cur).map((c) => (
                  <TableRow key={`${c.check}:${c.currency}`} data-testid="recon-check" data-ok={c.ok} data-status={c.status ?? (c.ok ? "ok" : "mismatch")}>
                    <TableCell>{t(`bo.fin.recon.check.${c.check}`)}</TableCell>
                    <TableCell>{c.currency} <Badge data-testid="recon-check-status">{t(`bo.fin.recon.status.${c.status ?? (c.ok ? "ok" : "mismatch")}`)}</Badge></TableCell>
                    <TableCell className="text-end tabular-nums">{c.expectedMinor}</TableCell>
                    <TableCell className="text-end tabular-nums">{c.actualMinor}</TableCell>
                    <TableCell className={`text-end tabular-nums ${c.ok ? "" : "font-semibold text-red-700"}`}>{c.diffMinor}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-2 text-xs text-ink-600">{t("bo.fin.recon.minorNote")}</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
