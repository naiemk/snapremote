import type { Locale } from "@snapremote/i18n"
import { formatMoney, listCategories, listPackages, listProducts, mediaSrc } from "../catalog"

const COUNTRY = "IR"
/** Decorative photo tile per real category slug. Unknown categories render without a photo. */
const CATEGORY_TILE: Record<string, number> = { pantry: 0, snacks: 7, drinks: 4 }

export type LandingCategory = { slug: string; name: string; count: number; tile: number | null }
export type LandingProduct = { slug: string; name: string; price: string; image: string | null }
export type LandingBasket = { slug: string; name: string; description: string; price: string; tile: number }

/** Real catalog data for the landing. Every section degrades to empty when the API is down. */
export async function landingData(locale: Locale) {
  const [cats, prods, pkgs] = await Promise.all([
    listCategories(COUNTRY, locale).catch(() => []),
    listProducts(COUNTRY, locale, { limit: 4 }).catch(() => ({ products: [], total: 0 })),
    listPackages(COUNTRY, locale).catch(() => []),
  ])
  const categories: LandingCategory[] = cats
    .filter((c) => c.productCount > 0)
    .map((c) => ({ slug: c.slug, name: c.name, count: c.productCount, tile: CATEGORY_TILE[c.slug] ?? null }))
  const products: LandingProduct[] = prods.products.map((p) => ({
    slug: p.slug,
    name: p.name,
    price: formatMoney(p.priceFrom, locale),
    image: mediaSrc(p.images[0], "320"),
  }))
  const baskets: LandingBasket[] = pkgs.slice(0, 3).map((p, i) => ({
    slug: p.slug,
    name: p.name,
    description: p.description ?? "",
    price: formatMoney(p.price, locale),
    tile: 12 + i,
  }))
  return { categories, products, baskets }
}

const DEFAULT_COUNTRY: Record<Locale, string> = { fa: "IR", en: "US", sv: "SE", tr: "TR" }
/** Delivery countries for the request form. The English, Swedish and Turkish sites do not offer Iran. */
export function requestCountries(locale: Locale) {
  const names = new Intl.DisplayNames([locale], { type: "region" })
  const codes = (["US", "CA", "SE", "AE", "TR", "IR"] as const).filter((c) => c !== "IR" || locale === "fa")
  return { defaultCountry: DEFAULT_COUNTRY[locale], countries: codes.map((code) => ({ code, label: names.of(code) ?? code })) }
}
