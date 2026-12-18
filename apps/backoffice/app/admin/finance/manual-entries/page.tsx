import Link from "next/link"
import { randomUUID } from "node:crypto"
import { Badge, Card, CardContent, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { money, when } from "../../../../lib/fmt"
import { ActionForm } from "../../../../components/action-form"
import { SUPPORTED_CURRENCIES } from "@snapremote/money"
import { approveEntry, proposeEntry, rejectEntry } from "./actions"

export const dynamic = "force-dynamic"

type Entry = { id: string; state: "pending" | "posted" | "rejected"; currency: string; memo: string; totalMinor: number; lines: { account: string; debitMinor?: number; creditMinor?: number }[]; createdAt: string }

export default async function Page() {
  const staff = await requireScope("ledger:read")
  const { t } = await getT()
  const { entries } = await apiJson<{ entries: Entry[] }>("GET", "/v1/ledger/manual-entries?limit=50")
  const input = "block min-h-11 rounded border px-2"
  return (
    <div className="space-y-4">
      <Link href="/admin/finance" className="text-sm text-brand-700 underline">{t("bo.fin.back")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.fin.manual.title")}</h1>
      <p className="text-sm text-ink-600">{t("bo.fin.manual.intro")}</p>
      {can(staff, "ledger:write") && (
        <Card>
          <CardHeader><CardTitle>{t("bo.fin.manual.propose")}</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={proposeEntry} submit={t("bo.fin.manual.submit")} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
              <label className="text-sm">{t("bo.fin.recon.currency")}<select name="currency" defaultValue="USD" required className={input}>{SUPPORTED_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
              <label className="text-sm">{t("bo.fin.memo")}<input name="memo" required maxLength={500} className={input} /></label>
              {[1, 2].map((i) => (
                <div key={i} className="flex basis-full flex-wrap items-end gap-3">
                  <label className="text-sm">{t("bo.fin.code")} {i}<input name={`account${i}`} required pattern="\d{4}" className={input} /></label>
                  <label className="text-sm">{t("bo.fin.debit")}<input name={`debit${i}`} inputMode="decimal" className={input} /></label>
                  <label className="text-sm">{t("bo.fin.credit")}<input name={`credit${i}`} inputMode="decimal" className={input} /></label>
                </div>
              ))}
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>{t("bo.fin.manual.list")}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {entries.length === 0 ? <p className="text-sm text-ink-600">{t("bo.fin.manual.none")}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.fin.date")}</TableHead>
                  <TableHead>{t("bo.fin.memo")}</TableHead>
                  <TableHead className="text-end">{t("bo.fin.total")}</TableHead>
                  <TableHead>{t("bo.fin.recon.status")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((e) => (
                  <TableRow key={e.id} data-testid="manual-entry" data-state={e.state}>
                    <TableCell>{when(e.createdAt)}</TableCell>
                    <TableCell>{e.memo}</TableCell>
                    <TableCell className="text-end tabular-nums">{money(e.totalMinor, e.currency)}</TableCell>
                    <TableCell><Badge>{t(`bo.fin.manual.state.${e.state}`)}</Badge></TableCell>
                    <TableCell>
                      {e.state === "pending" && can(staff, "ledger:approve") && (
                        <ActionForm action={approveEntry} submit={t("bo.fin.manual.approve")} confirm={t("bo.fin.manual.approveConfirm")}>
                          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                          <input type="hidden" name="id" value={e.id} />
                        </ActionForm>
                      )}
                      {e.state === "pending" && can(staff, "ledger:approve") && (
                        <ActionForm action={rejectEntry} submit={t("bo.fin.manual.reject")} confirm={t("bo.fin.manual.rejectConfirm")}>
                          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                          <input type="hidden" name="id" value={e.id} />
                        </ActionForm>
                      )}
                    </TableCell>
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
