import type { PackageMargin, PackagePlan } from "@snapremote/schemas"
import { Card, CardContent, Input } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { createPackage, createVersion, publishPackage, publishVersion, unpublishPackage, unpublishVersion } from "./actions"

export const dynamic = "force-dynamic"

const SIZES = ["single", "couple", "family", "large"]
const TIERS = ["basic", "standard", "premium"]
const CADENCES = ["weekly", "monthly"]
const sel = "h-8 rounded-md border border-line-200 bg-white px-2 text-sm"
const area = "w-full rounded-md border border-line-200 bg-white p-2 text-xs font-mono"
const money = (minor: number, cur: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(minor / 100)

async function margin(versionId: string, country: string): Promise<PackageMargin | null> {
  try {
    return await apiJson<PackageMargin>("GET", `/v1/admin/package-versions/${versionId}/margin?country=${country}`)
  } catch {
    return null
  }
}

export default async function Page() {
  const staff = await requireScope("catalog:read")
  const { t } = await getT()
  const write = can(staff, "catalog:write")
  const { packages } = await apiJson<{ packages: PackagePlan[] }>("GET", "/v1/admin/packages")
  const margins = new Map<string, PackageMargin | null>()
  for (const p of packages) {
    const country = p.prices[0]?.countryCode
    if (country) for (const v of p.versions) margins.set(v.id, await margin(v.id, country))
  }
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.admin.packages")}</h1>
      <p className="text-sm text-ink-600">{t("bo.pkg.note")}</p>
      {write && (
        <Card>
          <CardContent className="py-4">
            <ActionForm action={createPackage} submit={t("bo.pkg.create")}>
              <label className="grid gap-1 text-xs">{t("bo.pkg.slug")}<Input name="slug" required maxLength={120} className="h-8 w-40" /></label>
              <label className="grid gap-1 text-xs">{t("bo.pkg.name")}<Input name="name" required maxLength={200} className="h-8 w-48" /></label>
              <label className="grid gap-1 text-xs">{t("bo.pkg.size")}<select name="size" className={sel}>{SIZES.map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="grid gap-1 text-xs">{t("bo.pkg.tier")}<select name="tier" className={sel}>{TIERS.map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="grid gap-1 text-xs">{t("bo.pkg.cadence")}<select name="cadence" className={sel}>{CADENCES.map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="grid gap-1 text-xs">{t("bo.pkg.prices")}<textarea name="prices" required rows={2} className={area} placeholder="US USD 6500" /></label>
            </ActionForm>
          </CardContent>
        </Card>
      )}
      {packages.length === 0 && <p className="text-sm text-ink-600">{t("bo.pkg.empty")}</p>}
      {packages.map((p) => (
        <Card key={p.id} data-testid="package-plan">
          <CardContent className="space-y-3 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{p.name.en ?? p.slug}</div>
                <div className="text-xs text-ink-600">{p.slug} · {p.size} · {p.tier} · {p.cadence} · {t("bo.pkg.status")}: {p.status}</div>
                <div className="text-xs">{p.prices.map((x) => `${x.countryCode} ${money(x.priceMinor, x.currency)}`).join(" · ")}</div>
              </div>
              {write && (
                p.status === "published" ? (
                  <ActionForm action={unpublishPackage} submit={t("bo.pkg.unpublish")}><input type="hidden" name="id" value={p.id} /></ActionForm>
                ) : (
                  <ActionForm action={publishPackage} submit={t("bo.pkg.publish")}><input type="hidden" name="id" value={p.id} /></ActionForm>
                )
              )}
            </div>
            <h2 className="text-sm font-semibold">{t("bo.pkg.weeks")}</h2>
            <ul className="divide-y divide-line-200 text-sm">
              {p.versions.map((v) => {
                const m = margins.get(v.id)
                return (
                  <li key={v.id} className="flex flex-wrap items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div>{v.weekStart} · {v.status} · {v.items.length} items</div>
                      <div className="text-xs text-ink-600">
                        {m ? (
                          <>
                            {t("bo.pkg.retail")}: {m.retailMinor != null ? money(m.retailMinor, m.currency) : "-"} ·{" "}
                            {t("bo.pkg.margin")}: {m.marginBps == null ? t("bo.pkg.noCost") : `${(m.marginBps / 100).toFixed(1)}%${m.belowFloor ? ` (${t("bo.pkg.belowFloor")})` : ""}`}
                          </>
                        ) : null}
                      </div>
                    </div>
                    {write && (
                      v.status === "published" ? (
                        <ActionForm action={unpublishVersion} submit={t("bo.pkg.unpublish")}><input type="hidden" name="id" value={v.id} /></ActionForm>
                      ) : (
                        <ActionForm action={publishVersion} submit={t("bo.pkg.publish")}><input type="hidden" name="id" value={v.id} /></ActionForm>
                      )
                    )}
                  </li>
                )
              })}
            </ul>
            {write && (
              <ActionForm action={createVersion} submit={t("bo.pkg.addWeek")}>
                <input type="hidden" name="id" value={p.id} />
                <label className="grid gap-1 text-xs">{t("bo.pkg.weekStart")}<Input name="weekStart" required pattern="\d{4}-\d{2}-\d{2}" className="h-8 w-36" /></label>
                <label className="grid gap-1 text-xs">{t("bo.pkg.notes")}<Input name="notes" maxLength={500} className="h-8 w-64" /></label>
                <label className="grid gap-1 text-xs">{t("bo.pkg.items")}<textarea name="items" required rows={3} className={area} /></label>
              </ActionForm>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
