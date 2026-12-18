import { Card, CardContent, Input } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiBase, apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { setCardKill, setCountry, setCountryRails, setPricing } from "./actions"

export const dynamic = "force-dynamic"
const CODES = ["US", "CA", "SE", "AE", "TR", "IR"] as const
type RailSettings = { countries: Record<string, string[]>; defaults: string[]; cardKillSwitch: { enabled: boolean; reason: string | null; at: string | null } }
const RAILS = ["paypal", "crypto", "wallet"] as const
type Pricing = { countryCode: string; feeMinor: number; freeAboveMinor: number | null; isDefault: boolean }

/** The public country list only returns enabled countries, so absence means disabled. */
async function enabledCodes(): Promise<Set<string>> {
  const res = await fetch(`${apiBase()}/v1/countries`, { cache: "no-store" })
  const body = (await res.json()) as { countries: { code: string; enabled: boolean }[] }
  return new Set(body.countries.filter((c) => c.enabled).map((c) => c.code))
}

export default async function Page() {
  const staff = await requireScope("countries:read")
  const { t } = await getT()
  const railsAdmin = can(staff, "payments:admin")
  const [on, { pricing }, rails] = await Promise.all([
    enabledCodes(),
    apiJson<{ pricing: Pricing[] }>("GET", "/v1/admin/delivery-pricing"),
    can(staff, "payments:read") ? apiJson<RailSettings>("GET", "/v1/admin/payment-rails") : Promise.resolve(null),
  ])
  const write = can(staff, "countries:write")
  const price = new Map(pricing.map((p) => [p.countryCode, p]))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.admin.settings")}</h1>
      {!write && <p className="text-sm text-ink-600">{t("bo.readonly.note")}</p>}
      <Card>
        <CardContent className="py-4">
          <h2 className="font-medium">{t("bo.settings.countries")}</h2>
          <p className="mb-2 text-xs text-ink-600">{t("bo.settings.killNote")}</p>
          <ul>
            {CODES.map((c) => {
              const p = price.get(c)
              const enabled = on.has(c)
              return (
                <li key={c} className="space-y-2 border-b border-line-200 py-3" data-testid={`country-${c}`}>
                  <div className="flex items-center gap-2">
                    <span className="min-w-32 font-medium">{t(`country.${c}`)} ({c})</span>
                    <span className={enabled ? "text-sm text-green-700" : "text-sm text-red-600"}>{enabled ? t("bo.settings.enabled") : t("bo.settings.disabled")}</span>
                  </div>
                  {write && (
                    <ActionForm action={setCountry} submit={enabled ? t("bo.settings.disable") : t("bo.settings.enable")} variant={enabled ? "destructive" : "default"} confirm={c === "IR" || enabled ? t("bo.settings.confirm") : undefined}>
                      <input type="hidden" name="code" value={c} />
                      <input type="hidden" name="enabled" value={enabled ? "0" : "1"} />
                      <Input name="reason" placeholder={t("bo.settings.reason")} required minLength={3} maxLength={500} className="h-8 w-64 max-w-full" />
                    </ActionForm>
                  )}
                  {p && (
                    <div className="text-sm">
                      <span className="text-xs text-ink-600">{t("bo.settings.deliveryFee")}</span>
                      {write ? (
                        <ActionForm action={setPricing} submit={t("bo.settings.save")} variant="outline">
                          <input type="hidden" name="code" value={c} />
                          <label className="grid gap-1 text-xs">{t("bo.settings.fee")}<Input name="fee" inputMode="decimal" defaultValue={(p.feeMinor / 100).toFixed(2)} required className="h-8 w-28" /></label>
                          <label className="grid gap-1 text-xs">{t("bo.settings.freeAbove")}<Input name="freeAbove" inputMode="decimal" defaultValue={p.freeAboveMinor === null ? "" : (p.freeAboveMinor / 100).toFixed(2)} className="h-8 w-28" /></label>
                        </ActionForm>
                      ) : (
                        <span> {(p.feeMinor / 100).toFixed(2)} / {p.freeAboveMinor === null ? "-" : (p.freeAboveMinor / 100).toFixed(2)}</span>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </CardContent>
      </Card>
      {rails && (
        <Card>
          <CardContent className="py-4" data-testid="payment-rails">
            <h2 className="font-medium">{t("bo.rails.title")}</h2>
            <p className="mb-2 text-xs text-ink-600">{t("bo.rails.note")}</p>
            {!railsAdmin && <p className="mb-2 text-sm text-ink-600">{t("bo.rails.adminOnly")}</p>}
            <p className={rails.cardKillSwitch.enabled ? "text-sm font-medium text-red-600" : "text-sm text-green-700"} data-testid="card-kill-state">
              {rails.cardKillSwitch.enabled ? t("bo.rails.killOn") : t("bo.rails.killOff")}
            </p>
            {railsAdmin && (
              <ActionForm action={setCardKill} submit={rails.cardKillSwitch.enabled ? t("bo.rails.killDisable") : t("bo.rails.killEnable")} variant={rails.cardKillSwitch.enabled ? "default" : "destructive"} confirm={rails.cardKillSwitch.enabled ? undefined : t("bo.rails.killConfirm")}>
                <input type="hidden" name="enabled" value={rails.cardKillSwitch.enabled ? "0" : "1"} />
                <Input name="reason" placeholder={t("bo.rails.reason")} required minLength={3} maxLength={500} className="h-8 w-64 max-w-full" />
              </ActionForm>
            )}
            <ul className="mt-2">
              {CODES.map((c) => {
                const current = rails.countries[c] ?? rails.defaults
                return (
                  <li key={c} className="space-y-2 border-b border-line-200 py-3" data-testid={`rails-${c}`}>
                    <span className="min-w-32 font-medium">{t(`country.${c}`)} ({c})</span>
                    {railsAdmin ? (
                      <ActionForm action={setCountryRails} submit={t("bo.rails.save")} variant="outline">
                        <input type="hidden" name="code" value={c} />
                        {RAILS.map((r) => (
                          <label key={r} className="flex min-h-8 items-center gap-1 text-sm">
                            <input type="checkbox" name="rails" value={r} defaultChecked={current.includes(r)} />
                            {t(`bo.rails.${r}` as const)}
                          </label>
                        ))}
                        <Input name="reason" placeholder={t("bo.rails.reason")} required minLength={3} maxLength={500} className="h-8 w-48 max-w-full" />
                      </ActionForm>
                    ) : (
                      <span className="text-sm"> {current.filter((r): r is (typeof RAILS)[number] => (RAILS as readonly string[]).includes(r)).map((r) => t(`bo.rails.${r}`)).join(", ")}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
