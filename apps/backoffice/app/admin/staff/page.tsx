import { STAFF_ROLES } from "@snapremote/schemas"
import { Card, CardContent, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { archiveStaff, createStaff } from "./actions"

export const dynamic = "force-dynamic"
type Row = { id: string; email: string; name: string | null; roles: string[]; twoFactorEnabled: boolean; archivedAt: string | null }

export default async function Page() {
  const me = await requireScope("staff:manage")
  const { t } = await getT()
  const { staff } = await apiJson<{ staff: Row[] }>("GET", "/v1/admin/staff")
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.admin.staff")}</h1>
      <Card>
        <CardContent className="py-4">
          <h2 className="mb-2 font-medium">{t("bo.staff.create")}</h2>
          <ActionForm action={createStaff} submit={t("bo.staff.create")}>
            <label className="grid gap-1 text-xs">{t("bo.signin.email")}<Input name="email" type="email" required className="h-8 w-56 max-w-full" /></label>
            <label className="grid gap-1 text-xs">{t("bo.staff.name")}<Input name="name" className="h-8 w-40 max-w-full" /></label>
            <label className="grid gap-1 text-xs">{t("bo.staff.tempPassword")}<Input name="password" type="password" minLength={12} required autoComplete="new-password" className="h-8 w-48 max-w-full" /></label>
            <div className="flex basis-full flex-wrap gap-3 text-sm">
              {STAFF_ROLES.map((r) => (
                <label key={r} className="flex items-center gap-1"><input type="checkbox" name="roles" value={r} defaultChecked={r === "ops"} />{r}</label>
              ))}
            </div>
          </ActionForm>
          <p className="mt-2 text-xs text-ink-600">{t("bo.staff.hint")}</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="overflow-x-auto py-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("bo.signin.email")}</TableHead>
                <TableHead>{t("bo.staff.roles")}</TableHead>
                <TableHead>2FA</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.map((s) => (
                <TableRow key={s.id} className={s.archivedAt ? "opacity-50" : undefined}>
                  <TableCell className="font-medium">{s.email}{s.name ? ` (${s.name})` : ""}</TableCell>
                  <TableCell>{s.roles.join(", ")}</TableCell>
                  <TableCell>{s.twoFactorEnabled ? "✓" : "–"}</TableCell>
                  <TableCell>
                    {!s.archivedAt && s.id !== me.id && (
                      <ActionForm action={archiveStaff} submit={t("bo.staff.archive")} variant="destructive" confirm={t("bo.staff.archiveConfirm")}>
                        <input type="hidden" name="id" value={s.id} />
                      </ActionForm>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
