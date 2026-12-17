import { Card, CardContent, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { ActiveSwitch, CutoffInput } from "../../../components/areas/area-controls"
import { apiConfigured, boFetch, type BoArea } from "../../../lib/backoffice-api"
import { getT } from "../../../lib/locale"
import type { MessageKey } from "@snapremote/i18n"

export const dynamic = "force-dynamic"

export default async function Page() {
  const { t, locale } = await getT()
  const heading = <h1 className="text-xl font-semibold">{t("bo.areas.title")}</h1>
  if (!apiConfigured()) return <div className="space-y-4">{heading}<p className="text-sm text-ink-600">{t("bo.areas.noApi")}</p></div>
  const { areas } = await boFetch<{ areas: BoArea[] }>("GET", "/v1/admin/service-areas")
  return (
    <div className="space-y-4">
      {heading}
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
                      <TableCell><CutoffInput id={a.id} value={a.deliveryDays[0]?.cutoffTime.slice(0, 5) ?? ""} label={`${t("bo.areas.cutoff")} ${name}`} /></TableCell>
                      <TableCell><ActiveSwitch id={a.id} active={a.active} label={`${t("bo.areas.active")} ${name}`} /></TableCell>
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
