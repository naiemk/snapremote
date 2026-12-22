import { ProductCard } from "../../components/product-card"
import { getCountry, listProducts } from "../../lib/catalog"
import { getT } from "../../lib/locale"

const views = { deals: { onSale: "true" }, biggest: { onSale: "true", sort: "discount" }, popular: {} } as const

/** "See all" target for the home rails. */
export default async function Deals({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view: raw } = await searchParams
  const view = raw && raw in views ? (raw as keyof typeof views) : "deals"
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  const { products } = await listProducts(country, locale, { limit: 48, ...views[view] } as never).catch(() => ({ products: [] }))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t(`shop.hm.rail.${view}`)}</h1>
      {products.length === 0 ? (
        <p className="text-sm text-ink-600">{t("shop.catalog.empty")}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {products.map((p) => <ProductCard key={p.id} p={p} locale={locale} />)}
        </div>
      )}
    </div>
  )
}
