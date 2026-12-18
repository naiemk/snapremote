import Link from "next/link"
import type { MessageKey } from "@snapremote/i18n"
import { Card, CardContent } from "@snapremote/ui"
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
      {packages.length === 0 && <p className="text-sm text-ink-600" data-testid="packages-empty">{t("shop.pkg.empty")}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {packages.map((p) => (
          <Link key={p.id} href={`/packages/${p.slug}`} data-testid="package-card">
            <Card className="h-full transition hover:bg-brand-50">
              <CardContent className="space-y-1 py-4">
                <h2 className="font-semibold">{p.name}</h2>
                <p className="text-xs text-ink-600">{t(`shop.pkg.size.${p.size}` as MessageKey)} · {t(`shop.pkg.tier.${p.tier}` as MessageKey)}</p>
                <p className="text-lg font-bold text-brand-700">
                  {formatMoney(p.price, locale)} <span className="text-xs font-normal text-ink-600">{t(`shop.pkg.cadence.${p.cadence}` as MessageKey)}</span>
                </p>
                {p.contents && p.contents.savingMinor > 0 && <p className="text-xs text-ink-600">{t("shop.pkg.saving", { amount: formatMoney({ amountMinor: p.contents.savingMinor, currency: p.price.currency }, locale) })}</p>}
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
