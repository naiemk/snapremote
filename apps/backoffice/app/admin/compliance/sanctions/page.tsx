import { randomUUID } from "node:crypto"
import Link from "next/link"
import { Card, Input } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { when } from "../../../../lib/fmt"
import { ActionForm } from "../../../../components/action-form"
import { importSanctions } from "../actions"

export const dynamic = "force-dynamic"

export default async function Page() {
  const staff = await requireScope("compliance:read")
  const { t } = await getT()
  const { lists } = await apiJson<{ lists: { listName: string; active: number; lastImportedAt: string | null }[] }>("GET", "/v1/admin/compliance/sanctions")
  return (
    <div className="space-y-4">
      <Link href="/admin/compliance" className="text-xs text-ink-600">{t("bo.compliance.title")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.compliance.sanctions")}</h1>
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-line-200 text-xs text-ink-600">
            <tr>
              <th className="p-3 text-start font-medium">{t("bo.compliance.listName")}</th>
              <th className="p-3 text-start font-medium">{t("bo.compliance.sanctions.entries")}</th>
              <th className="p-3 text-start font-medium">{t("bo.compliance.sanctions.importedAt")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-200">
            {lists.map((l) => (
              <tr key={l.listName} data-testid="sanctions-row">
                <td className="p-3 font-medium">{l.listName}</td>
                <td className="p-3 tabular-nums">{l.active}</td>
                <td className="p-3 text-xs text-ink-600">{when(l.lastImportedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lists.length === 0 && <p className="p-6 text-sm text-ink-600">{t("bo.compliance.sanctions.none")}</p>}
      </Card>
      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.sanctions.import")}</h2>
        {can(staff, "compliance:admin") ? (
          <ActionForm action={importSanctions} submit={t("bo.compliance.sanctions.submit")} className="flex flex-col gap-2 text-sm">
            <p className="text-xs text-ink-600">{t("bo.compliance.sanctions.importHint")}</p>
            <input type="hidden" name="idempotencyKey" value={randomUUID()} />
            <label>{t("bo.compliance.sanctions.listName")}<Input name="listName" required minLength={2} maxLength={60} /></label>
            <label className="grid gap-1">{t("bo.compliance.sanctions.file")}<input type="file" name="file" accept=".csv,.json,text/csv,application/json" className="max-w-full text-sm" /></label>
            <label className="grid gap-1">{t("bo.compliance.sanctions.paste")}<textarea name="entries" rows={8} dir="ltr" className="rounded border border-line-200 bg-white p-2 font-mono text-xs" /></label>
            <label className="flex items-center gap-2"><input type="checkbox" name="replace" />{t("bo.compliance.sanctions.replace")}</label>
          </ActionForm>
        ) : (
          <p className="text-xs text-ink-600">{t("bo.compliance.sanctions.noAdmin")}</p>
        )}
      </section>
    </div>
  )
}
