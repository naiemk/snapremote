import Link from "next/link"
import { Button } from "@snapremote/ui"
import { ProductCard } from "../components/product-card"
import { getCountry, listCategories, listProducts } from "../lib/catalog"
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
  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-2xl bg-brand-50 p-5">
        <h1 className="text-2xl font-bold leading-tight text-brand-700">{t("shop.home.title")}</h1>
        <p className="text-sm text-ink-600">{t("shop.home.subtitle")}</p>
        <Button asChild>
          <Link href="/onboarding">{t("shop.home.cta")}</Link>
        </Button>
        <Link href="/packages" className="block text-sm font-medium text-brand-700 underline">{t("shop.home.packages")}</Link>
      </section>
      {occasions.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("shop.occ.title")}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {occasions.map((o) => (
              <Link key={o.id} href={`/o/${o.slug}`} className="flex items-center gap-3 rounded-2xl bg-brand-50 p-4">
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
    </div>
  )
}
