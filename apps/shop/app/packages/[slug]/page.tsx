import Link from "next/link"
import { notFound } from "next/navigation"
import type { MessageKey } from "@snapremote/i18n"
import { Card, CardContent } from "@snapremote/ui"
import { AddPackage } from "../../../components/buy/add-package"
import { formatMoney, getCountry, getPackage } from "../../../lib/catalog"
import { getT } from "../../../lib/locale"
import { packagePhoto, packagePhotoCaption } from "../../../lib/package-photos"

export const dynamic = "force-dynamic"

export default async function PackagePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  const p = await getPackage(country, locale, slug).catch(() => null)
  if (!p) notFound()
  const photo = packagePhoto(p.slug)
  const money = (amountMinor: number) => formatMoney({ amountMinor, currency: p.price.currency }, locale)
  return (
    <div className="space-y-6">
      <nav className="text-xs text-ink-600">
        <Link href="/">{t("nav.home")}</Link>{" / "}<Link href="/packages">{t("shop.pkg.title")}</Link>
      </nav>
      {photo && (
        <figure className="max-w-2xl space-y-1">
          <img src={photo} alt={p.name} width={900} height={600} className="aspect-[3/2] w-full rounded-2xl border border-line-200 object-cover" data-testid="package-photo" />
          <figcaption className="text-xs text-ink-600">{packagePhotoCaption(locale)}</figcaption>
        </figure>
      )}
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold" data-testid="package-name">{p.name}</h1>
        <p className="text-xs text-ink-600">{t(`shop.pkg.size.${p.size}` as MessageKey)} · {t(`shop.pkg.tier.${p.tier}` as MessageKey)}</p>
        <p className="text-2xl font-bold text-brand-700">
          {formatMoney(p.price, locale)} <span className="text-sm font-normal text-ink-600">{t(`shop.pkg.cadence.${p.cadence}` as MessageKey)}</span>
        </p>
        {p.description && <p className="text-sm text-ink-600" dir="auto">{p.description}</p>}
        <p className="text-sm">{t("shop.pkg.freeDelivery")}</p>
      </div>
      <AddPackage locale={locale} planId={p.id} />
      {p.contents ? (
        <Card>
          <CardContent className="space-y-2 py-4">
            <h2 className="text-sm font-semibold">{t("shop.pkg.contents")}</h2>
            <ul className="divide-y divide-line-200 text-sm">
              {p.contents.items.map((i) => (
                <li key={i.variantId} className="flex items-center justify-between gap-2 py-2">
                  <span dir="auto">{i.qty} x {i.name}</span>
                  <span className="text-ink-600">{money(i.unitPriceMinor * i.qty)}</span>
                </li>
              ))}
            </ul>
            {p.contents.savingMinor > 0 && <p className="text-xs text-ink-600">{t("shop.pkg.saving", { amount: money(p.contents.savingMinor) })}</p>}
            {p.contents.whatChanges && (
              <div className="rounded-lg bg-brand-50 p-3 text-sm">
                <p className="font-medium">{t("shop.pkg.whatChanges")}</p>
                <p dir="auto">{p.contents.whatChanges}</p>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-ink-600">{t("shop.pkg.noContents")}</p>
      )}
      {p.upcomingWeeks.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t("shop.pkg.nextWeeks")}</h2>
          <ul className="space-y-1 text-sm">
            {p.upcomingWeeks.map((w) => (
              <li key={w.weekStart}><span className="font-medium">{t("shop.pkg.weekOf", { date: w.weekStart })}</span>{w.whatChanges && <span className="text-ink-600" dir="auto"> - {w.whatChanges}</span>}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
