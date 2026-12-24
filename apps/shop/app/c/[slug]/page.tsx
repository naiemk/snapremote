import Link from "next/link"
import { notFound } from "next/navigation"
import { ProductCard } from "../../../components/product-card"
import { getCountry, listCategories, listProducts } from "../../../lib/catalog"
import { getT } from "../../../lib/locale"

const CAT_ART = new Set<string>(["bread", "staples", "legumes", "meat", "dairy", "fruit", "vegetables", "canned", "beverages", "nuts", "spices", "household", "personal-care", "senior-care"])

export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  const [categories, { products, total }] = await Promise.all([
    listCategories(country, locale).catch(() => []),
    listProducts(country, locale, { category: slug, limit: 48 }).catch(() => ({ products: [], total: 0 })),
  ])
  const category = categories.find((c) => c.slug === slug)
  if (!category) notFound()
  return (
    <div className="space-y-4">
      <nav className="text-xs text-ink-600">
        <Link href="/">{t("nav.home")}</Link> / <span>{category.name}</span>
      </nav>
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-3">
          {CAT_ART.has(category.slug) && (
            <img src={`/cat/${category.slug}.svg`} alt="" width={48} height={48} className="size-12 rounded-full object-cover" />
          )}
          <h1 className="text-xl font-semibold">{category.name}</h1>
        </div>
        <span className="text-sm text-ink-600">{t("shop.catalog.products", { n: total })}</span>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {categories.map((c) => (
          <Link key={c.id} href={`/c/${c.slug}`} className={`shrink-0 rounded-full border px-3 py-1 text-sm ${c.slug === slug ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line-200 bg-white"}`}>
            {c.name}
          </Link>
        ))}
      </div>
      {products.length === 0 ? (
        <p className="text-sm text-ink-600">{t("shop.catalog.empty")}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {products.map((p) => (
            <ProductCard key={p.id} p={p} locale={locale} noPhoto={t("shop.catalog.noPhoto")} />
          ))}
        </div>
      )}
    </div>
  )
}
