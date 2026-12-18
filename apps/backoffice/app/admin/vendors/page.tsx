import { Card, CardContent, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import type { VendorDto } from "@snapremote/schemas"
import { apiFetch } from "../../../lib/api"
import { can, requireScope } from "../../../lib/auth"
import { ActionForm } from "../../../components/action-form"
import { createVendor, setVendorActive, setVendorReliability } from "./actions"
import { getT } from "../../../lib/locale"

export const dynamic = "force-dynamic"
const field = "rounded border border-line-200 bg-white px-2 py-1 text-sm"

export default async function Page() {
  const staff = await requireScope("vendors:read")
  const write = can(staff, "vendors:write")
  const { t } = await getT()
  const { vendors } = await apiFetch<{ vendors: VendorDto[] }>("/v1/admin/vendors")
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.vendors.title")}</h1>
      {!write && <p className="text-sm text-ink-600">{t("bo.readonly.note")}</p>}
      {write && (
        <Card>
          <CardContent className="py-3">
            <ActionForm action={createVendor} submit={t("bo.vendors.add")}>
              <input name="name" required placeholder={t("bo.vendors.name")} aria-label={t("bo.vendors.name")} className={field} />
              <input name="countryCode" required maxLength={2} defaultValue="IR" aria-label={t("bo.vendors.country")} className={`${field} w-16`} />
              <select name="channel" aria-label={t("bo.vendors.channel")} className={field}>
                {["phone", "whatsapp", "telegram", "app", "other"].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input name="contactHandle" placeholder={t("bo.vendors.contact")} aria-label={t("bo.vendors.contact")} className={field} />
              <input name="areaSlugs" placeholder={t("bo.vendors.areas")} aria-label={t("bo.vendors.areas")} className={`${field} w-56`} />
              <input name="reliabilityScore" type="number" min={0} max={100} defaultValue={50} aria-label={t("bo.vendors.reliability")} className={`${field} w-20`} />
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="overflow-x-auto py-2">
          {vendors.length === 0 ? <p className="py-4 text-sm text-ink-600">{t("bo.vendors.empty")}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.vendors.name")}</TableHead>
                  <TableHead>{t("bo.vendors.channel")}</TableHead>
                  <TableHead>{t("bo.vendors.reliability")}</TableHead>
                  <TableHead>{t("bo.areas.active")}</TableHead>
                  {write && <TableHead>{t("bo.areas.edit")}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {vendors.map((v) => (
                  <TableRow key={v.id} data-testid="vendor-row">
                    <TableCell className="font-medium">{v.name} <span className="text-xs text-ink-600">({v.countryCode})</span></TableCell>
                    <TableCell className="text-xs">{v.channel}{v.contactHandle ? ` · ${v.contactHandle}` : ""}</TableCell>
                    <TableCell>{v.reliabilityScore}</TableCell>
                    <TableCell>{v.active ? t("bo.settings.enabled") : t("bo.settings.disabled")}</TableCell>
                    {write && (
                      <TableCell className="min-w-64 space-y-2">
                        <ActionForm action={setVendorActive} submit={v.active ? t("bo.settings.disable") : t("bo.settings.enable")} variant="outline">
                          <input type="hidden" name="id" value={v.id} />
                          <input type="hidden" name="active" value={v.active ? "0" : "1"} />
                        </ActionForm>
                        <ActionForm action={setVendorReliability} submit={t("bo.settings.save")} variant="outline">
                          <input type="hidden" name="id" value={v.id} />
                          <input name="areaSlugs" defaultValue={v.areaSlugs.join(", ")} aria-label={t("bo.vendors.areas")} className={`${field} w-44`} />
                          <input name="reliabilityScore" type="number" min={0} max={100} defaultValue={v.reliabilityScore} aria-label={t("bo.vendors.reliability")} className={`${field} w-20`} />
                        </ActionForm>
                      </TableCell>
                    )}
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
