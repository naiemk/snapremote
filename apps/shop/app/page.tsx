import Link from "next/link"
import { Button } from "@snapremote/ui"
import { ProductCard } from "../components/product-card"
import type { MessageKey } from "@snapremote/i18n"
import { PackageCard } from "../components/package-card"
import { TrustStrip } from "../components/trust-strip"
import { getCountry, getPackage, listCategories, listPackages, listProducts } from "../lib/catalog"
import { listContent } from "../lib/content"
import { getT } from "../lib/locale"

export default async function Home() {
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  let failed = false
  const occasions = await listContent(country, locale, "occasion").catch(() => [])
  const [categories, featured] = await Promise.all([
    listCategories(country, locale).catch(() => ((failed = true), [])),
    listProducts(country, locale, { limit: 8 }).catch(() => ((failed = true), { products: [], total: 0 })),
  ])
  const packages = (await listPackages(country, locale).catch(() => [])).slice(0, 4)
  // The list omits contents; load each detail so the card can show a real item count.
  const counts = await Promise.all(packages.map((p) => getPackage(country, locale, p.slug).then((d) => d?.contents?.items.reduce((n, i) => n + i.qty, 0) ?? null, () => null)))
  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-600 to-brand-700 p-5 text-white sm:p-8" data-testid="home-hero">
        <div className="pointer-events-none absolute -end-8 -top-8 size-40 rounded-full bg-saffron-500/20" aria-hidden />
        <div className="relative space-y-3">
          {country && (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium" data-testid="delivery-chip">
              <span aria-hidden>📍</span>
              <span className="truncate">{t("shop.hero.deliveringTo", { place: t(`country.${country}` as MessageKey) })}</span>
            </span>
          )}
          <h1 className="text-2xl font-bold leading-snug sm:text-4xl">{t("shop.hero.title")}</h1>
          <p className="max-w-xl text-sm text-white/90 sm:text-base">{t("shop.hero.subtitle")}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
            <Button asChild className="h-11 bg-saffron-500 px-5 text-ink-900 hover:bg-saffron-500/90">
              <Link href="/onboarding" data-testid="home-cta">{t("shop.hero.cta")}</Link>
            </Button>
            <Link href="/onboarding" className="text-sm font-medium text-white underline">{t("shop.home.cta")}</Link>
          </div>
        </div>
      </section>
      <section className="space-y-3" data-testid="home-baskets">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">{t("shop.home.baskets")}</h2>
            <p className="text-xs text-ink-600">{t("shop.home.basketsSub")}</p>
          </div>
          <Link href="/packages" className="shrink-0 text-sm font-medium text-brand-700">{t("shop.home.seeAll")}</Link>
        </div>
        {packages.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-4">
            {packages.map((p, i) => (
              <PackageCard key={p.id} p={p} locale={locale} testId="home-package-card" itemsLabel={counts[i] ? t("shop.home.basketItems", { n: counts[i] }) : null} cadence={t(`shop.pkg.cadence.${p.cadence}` as MessageKey)} />
            ))}
          </div>
        ) : (
          <p className="rounded-2xl bg-surface-100 p-4 text-sm text-ink-600">{t("shop.home.basketsEmpty")}</p>
        )}
      </section>
      {occasions.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("shop.home.gifts")}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {occasions.map((o) => (
              <Link key={o.id} href={`/o/${o.slug}`} className="flex items-center gap-3 rounded-2xl bg-gradient-to-br from-saffron-50 to-white p-4 ring-1 ring-line-200 transition hover:shadow-md">
                <span className="text-3xl" aria-hidden>{o.heroEmoji ?? ""}</span>
                <span className="min-w-0">
                  <span className="block break-words font-medium">{o.title}</span>
                  {o.summary && <span className="block truncate text-xs text-ink-600">{o.summary}</span>}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
      {failed && <p className="rounded-xl bg-surface-100 p-3 text-sm text-ink-600">{t("shop.catalog.error")}</p>}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("shop.home.categories")}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
          {categories.map((c) => (
            <Link key={c.id} href={`/c/${c.slug}`} className="flex aspect-[4/3] flex-col justify-end rounded-2xl bg-surface-100 p-3 transition hover:bg-brand-50">
              <span className="font-medium">{c.name}</span>
              <span className="text-xs text-ink-600">{t("shop.catalog.products", { n: c.productCount })}</span>
            </Link>
          ))}
        </div>
        {!failed && categories.length === 0 && <p className="text-sm text-ink-600">{t("shop.catalog.empty")}</p>}
      </section>
      {featured.products.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("shop.catalog.featured")}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {featured.products.map((p) => (
              <ProductCard key={p.id} p={p} locale={locale} noPhoto={t("shop.catalog.noPhoto")} />
            ))}
          </div>
        </section>
      )}
      <TrustStrip t={t} />
    </div>
  )
}
