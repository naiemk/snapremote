import { Card, CardContent } from "@snapremote/ui"
import { CountryToggle } from "../../../components/areas/country-toggle"
import { apiConfigured } from "../../../lib/backoffice-api"
import { getT } from "../../../lib/locale"

export const dynamic = "force-dynamic"
const CODES = ["US", "CA", "SE", "AE", "TR", "IR"] as const

/** The public country list only returns enabled countries, so absence means disabled. */
async function enabledCodes(): Promise<Set<string>> {
  const res = await fetch(`${(process.env.API_URL ?? "").replace(/\/$/, "")}/v1/countries`, { cache: "no-store" })
  const body = (await res.json()) as { countries: { code: string; enabled: boolean }[] }
  return new Set(body.countries.filter((c) => c.enabled).map((c) => c.code))
}

export default async function Page() {
  const { t } = await getT()
  const heading = <h1 className="text-xl font-semibold">{t("bo.admin.settings")}</h1>
  if (!apiConfigured()) return <div className="space-y-4">{heading}<p className="text-sm text-ink-600">{t("bo.areas.noApi")}</p></div>
  const on = await enabledCodes()
  const labels = { reason: t("bo.settings.reason"), enable: t("bo.settings.enable"), disable: t("bo.settings.disable"), enabled: t("bo.settings.enabled"), disabled: t("bo.settings.disabled") }
  return (
    <div className="space-y-4">
      {heading}
      <Card>
        <CardContent className="py-4">
          <h2 className="font-medium">{t("bo.settings.countries")}</h2>
          <p className="mb-2 text-xs text-ink-600">{t("bo.settings.killNote")}</p>
          <ul>{CODES.map((c) => <CountryToggle key={c} code={c} name={t(`country.${c}`)} enabled={on.has(c)} labels={labels} />)}</ul>
        </CardContent>
      </Card>
    </div>
  )
}
