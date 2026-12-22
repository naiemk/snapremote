import Link from "next/link"
import type { MessageKey } from "@snapremote/i18n"
import { PackageCard } from "../../components/package-card"
import { formatMoney, getCountry, listPackages } from "../../lib/catalog"
import { getT } from "../../lib/locale"

export const dynamic = "force-dynamic"

export default async function PackagesPage() {
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  const packages = await listPackages(country, locale).catch(() => [])
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("shop.pkg.title")}</h1>
        <p className="text-sm text-ink-600">{t("shop.pkg.subtitle")}</p>
      </div>
      {packages.length === 0 && (
        <div className="rounded-2xl border border-dashed border-line-200 bg-white p-6 text-center" data-testid="packages-empty">
          <p className="text-sm text-ink-600">{t("shop.pkg.empty")}</p>
          <Link href="/search" className="mt-2 inline-block text-sm font-medium text-brand-700 underline">{t("nav.search")}</Link>
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
        {packages.map((p) => (
          <div key={p.id} className="space-y-1">
            <PackageCard p={p} locale={locale} itemsLabel={`${t(`shop.pkg.size.${p.size}` as MessageKey)} · ${t(`shop.pkg.tier.${p.tier}` as MessageKey)}`} cadence={t(`shop.pkg.cadence.${p.cadence}` as MessageKey)} />
            {p.contents && p.contents.savingMinor > 0 && <p className="px-1 text-xs text-ink-600">{t("shop.pkg.saving", { amount: formatMoney({ amountMinor: p.contents.savingMinor, currency: p.price.currency }, locale) })}</p>}
          </div>
        ))}
      </div>
    </div>
  )
}
