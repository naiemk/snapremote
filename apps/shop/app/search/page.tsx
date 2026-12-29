import { RequestProductForm } from "../../components/search/request-form"
import { SearchBox } from "../../components/search/search-box"
import { ProductCard } from "../../components/product-card"
import { getCountry, get, type CatalogProduct } from "../../lib/catalog"
import { getT } from "../../lib/locale"

type Result = { products: CatalogProduct[]; total: number; suggestions: string[] }

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q: raw } = await searchParams
  const q = (raw ?? "").trim().slice(0, 100)
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  let failed = false
  const result: Result | null =
    q && country ? await get<Result>("/v1/catalog/search", { q, country, locale, limit: 24 }).catch(() => ((failed = true), null)) : null

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("search.title")}</h1>
      <SearchBox locale={locale} country={country} initial={q} />
      {failed && <p className="text-sm text-ink-600">{t("search.error")}</p>}
      {!q && <p className="text-sm text-ink-600">{t("search.prompt")}</p>}
      {result && result.total > 0 && (
        <>
          <p className="text-sm text-ink-600" data-testid="search-count">
            {t("search.results", { n: result.total, q })}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {result.products.map((p) => (
              <ProductCard key={p.id} p={p} locale={locale} noPhoto={t("shop.catalog.noPhoto")} />
            ))}
          </div>
        </>
      )}
      {result && result.total === 0 && country && (
        <section className="space-y-4" data-testid="search-empty">
          <div>
            <h2 className="text-base font-semibold">{t("search.none", { q })}</h2>
            <p className="text-sm text-ink-600">{t("search.noneHint")}</p>
          </div>
          {result.suggestions.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs text-ink-600">{t("search.popular")}</h3>
              <div className="flex flex-wrap gap-2">
                {result.suggestions.map((s) => (
                  <a key={s} href={`/search?q=${encodeURIComponent(s)}`} className="rounded-full border border-line-200 bg-white px-3 py-1 text-sm">
                    {s}
                  </a>
                ))}
              </div>
            </div>
          )}
          <RequestProductForm locale={locale} country={country} initial={q} />
        </section>
      )}
      {result && result.total <= 3 && (
        <a
          href={`/welcome/request?source=search&q=${encodeURIComponent(q)}`}
          data-track="search-request-link"
          data-testid="search-request-link"
          className="block rounded-xl border border-line-200 bg-white p-3 active:scale-[0.99]"
        >
          <b className="block text-sm">{t("landing.search.cant")}</b>
          <span className="text-sm text-ink-600">{t("landing.search.cantP")}</span>
        </a>
      )}
    </div>
  )
}
