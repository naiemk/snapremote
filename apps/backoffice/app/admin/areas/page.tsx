import { Card, CardContent, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { apiFetch, type BoArea } from "../../../lib/api"
import { can, requireScope } from "../../../lib/auth"
import { ActionForm } from "../../../components/action-form"
import { setAreaActive, setDays } from "./actions"
import { getT } from "../../../lib/locale"
import type { MessageKey } from "@snapremote/i18n"

export const dynamic = "force-dynamic"

export default async function Page() {
  const staff = await requireScope("areas:read")
  const write = can(staff, "areas:write")
  const { t, locale } = await getT()
  const heading = <h1 className="text-xl font-semibold">{t("bo.areas.title")}</h1>
  const { areas } = await apiFetch<{ areas: BoArea[] }>("/v1/admin/service-areas")
  return (
    <div className="space-y-4">
      {heading}
      {!write && <p className="text-sm text-ink-600">{t("bo.readonly.note")}</p>}
      <Card>
        <CardContent className="overflow-x-auto py-2">
          {areas.length === 0 ? <p className="py-4 text-sm text-ink-600">{t("bo.areas.empty")}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.areas.name")}</TableHead>
                  <TableHead>{t("bo.areas.days")}</TableHead>
                  <TableHead>{t("bo.areas.windows")}</TableHead>
                  <TableHead>{t("bo.areas.cutoff")}</TableHead>
                  <TableHead>{t("bo.areas.active")}</TableHead>
                  {write && <TableHead>{t("bo.areas.edit")}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {areas.map((a) => {
                  const name = a.name[locale] ?? a.name.en ?? a.slug
                  return (
                    <TableRow key={a.id}>
                      <TableCell className="font-medium">{name} <span className="text-xs text-ink-600">({a.countryCode})</span></TableCell>
                      <TableCell>{a.deliveryDays.filter((d) => d.active).map((d) => t(`weekday.${d.weekday}` as MessageKey)).join(", ")}</TableCell>
                      <TableCell className="text-xs">{a.deliveryWindows.filter((w) => w.active).map((w) => `${w.label} ${w.startsAt.slice(0, 5)}-${w.endsAt.slice(0, 5)}`).join(", ")}</TableCell>
                      <TableCell dir="ltr">{a.deliveryDays[0]?.cutoffTime.slice(0, 5) ?? ""}</TableCell>
                      <TableCell>{a.active ? t("bo.settings.enabled") : t("bo.settings.disabled")}</TableCell>
                      {write && (
                        <TableCell className="min-w-64 space-y-2">
                          <ActionForm action={setAreaActive} submit={a.active ? t("bo.settings.disable") : t("bo.settings.enable")} variant="outline">
                            <input type="hidden" name="id" value={a.id} />
                            <input type="hidden" name="active" value={a.active ? "0" : "1"} />
                          </ActionForm>
                          <ActionForm action={setDays} submit={t("bo.settings.save")} variant="outline">
                            <input type="hidden" name="id" value={a.id} />
                            <div className="flex basis-full flex-wrap gap-2 text-xs">
                              {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                                <label key={d} className="flex items-center gap-1"><input type="checkbox" name={`d${d}`} defaultChecked={a.deliveryDays.some((x) => x.weekday === d && x.active)} />{t(`weekday.${d}` as MessageKey)}</label>
                              ))}
                            </div>
                            <label className="grid gap-1 text-xs">{t("bo.areas.cutoff")}<input name="cutoff" type="time" defaultValue={a.deliveryDays[0]?.cutoffTime.slice(0, 5) ?? "12:00"} className="rounded border border-line-200 px-2 py-1" /></label>
                            <label className="grid gap-1 text-xs">{t("bo.areas.lead")}<input name="lead" type="number" min={0} max={14} defaultValue={a.deliveryDays[0]?.leadDays ?? 1} className="w-16 rounded border border-line-200 px-2 py-1" /></label>
                          </ActionForm>
                        </TableCell>
                      )}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
