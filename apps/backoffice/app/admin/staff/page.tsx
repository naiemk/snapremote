import { ALL_SCOPES, HUMAN_ONLY_SCOPES, STAFF_ROLES } from "@snapremote/schemas"
import { Card, CardContent, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { KeyForm } from "./key-form"
import { archiveStaff, createKey, createStaff, revokeKey } from "./actions"

export const dynamic = "force-dynamic"
type Row = { id: string; email: string; name: string | null; roles: string[]; twoFactorEnabled: boolean; archivedAt: string | null }

type Key = { id: string; name: string; prefix: string; scopes: string[]; expiresAt: string | null; revokedAt: string | null }

export default async function Page() {
  const me = await requireScope("staff:manage")
  const { t } = await getT()
  const { staff } = await apiJson<{ staff: Row[] }>("GET", "/v1/admin/staff")
  const { tokens } = await apiJson<{ tokens: Key[] }>("GET", "/v1/admin/tokens")
  const mine = new Set<string>(me.scopes)
  // staff:manage and the scopes below are refused for every key by their handlers, so they are not offered
  const ALWAYS_HUMAN = ["staff:manage", "proposals:decide", "ledger:approve", "disputes:decide"]
  const grantable = ALL_SCOPES.filter((sc) => mine.has(sc) && !ALWAYS_HUMAN.includes(sc))
  const formKey = crypto.randomUUID()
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
      <Card>
        <CardContent className="py-4">
          <h2 className="mb-2 font-medium">{t("bo.keys.create")}</h2>
          <KeyForm
            action={createKey}
            idempotencyKey={formKey}
            submit={t("bo.keys.create")}
            reveal={{ title: t("bo.keys.secretTitle"), warning: t("bo.keys.secretWarning"), dismiss: t("bo.keys.secretDismiss") }}
          >
            <label className="grid gap-1 text-xs">{t("bo.keys.name")}<Input name="name" required maxLength={100} className="h-8 w-48 max-w-full" /></label>
            <label className="grid gap-1 text-xs">{t("bo.keys.days")}<Input name="days" type="number" min={1} max={90} defaultValue={90} className="h-8 w-24" /></label>
            <div className="flex basis-full flex-wrap gap-x-3 gap-y-1 text-xs">
              {grantable.map((sc) => (
                <label key={sc} className="flex items-center gap-1"><input type="checkbox" name="scopes" value={sc} />{sc}{(HUMAN_ONLY_SCOPES as readonly string[]).includes(sc) ? " *" : ""}</label>
              ))}
            </div>
          </KeyForm>
          <p className="mt-2 text-xs text-ink-600">{t("bo.keys.hint")}</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="overflow-x-auto py-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("bo.keys.name")}</TableHead>
                <TableHead>{t("bo.keys.scopes")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tokens.map((k) => (
                <TableRow key={k.id} className={k.revokedAt ? "opacity-50" : undefined}>
                  <TableCell className="font-medium">{k.name} <span className="text-xs text-ink-600">{k.prefix}</span></TableCell>
                  <TableCell className="text-xs">{k.scopes.join(", ")}</TableCell>
                  <TableCell>
                    {!k.revokedAt && (
                      <ActionForm action={revokeKey} submit={t("bo.keys.revoke")} variant="destructive" confirm={t("bo.keys.revokeConfirm")}>
                        <input type="hidden" name="id" value={k.id} />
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
