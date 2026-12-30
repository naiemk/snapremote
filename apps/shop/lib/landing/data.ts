import type { Locale } from "@snapremote/i18n"
import { formatMoney, listCategories, listPackages, listProducts, mediaSrc } from "../catalog"

const COUNTRY = "IR"
/** Curated landing photos by category slug (public/landing). */
const CATEGORY_PHOTOS: Record<string, string> = { meat: "/landing/cat-meat.webp" }
export type LandingCategory = { slug: string; name: string; count: number; image: string | null }
export type LandingProduct = { slug: string; name: string; price: string; image: string | null }
export type LandingBasket = { slug: string; name: string; description: string; price: string }

/** Real catalog data for the landing. Every section degrades to empty when the API is down. */
export async function landingData(locale: Locale) {
  const [cats, prods, pkgs] = await Promise.all([
    listCategories(COUNTRY, locale).catch(() => []),
    listProducts(COUNTRY, locale, { limit: 4 }).catch(() => ({ products: [], total: 0 })),
    listPackages(COUNTRY, locale).catch(() => []),
  ])
  // Category photo = first product photo of that category (a wrong picture is worse than none),
  // except where a curated landing photo exists.
  const categories: LandingCategory[] = await Promise.all(
    cats
      .filter((c) => c.productCount > 0)
      .map(async (c) => {
        const first = await listProducts(COUNTRY, locale, { category: c.slug, limit: 1 }).catch(() => ({ products: [] }))
        return { slug: c.slug, name: c.name, count: c.productCount, image: CATEGORY_PHOTOS[c.slug] ?? mediaSrc(first.products[0]?.images[0], "320") }
      }),
  )
  const products: LandingProduct[] = prods.products.map((p) => ({
    slug: p.slug,
    name: p.name,
    price: formatMoney(p.priceFrom, locale),
    image: mediaSrc(p.images[0], "320"),
  }))
  const baskets: LandingBasket[] = pkgs.slice(0, 3).map((p) => ({
    slug: p.slug,
    name: p.name,
    description: p.description ?? "",
    price: formatMoney(p.price, locale),
  }))
  return { categories, products, baskets }
}

/** Buyer regions for the request form. Everything ships to Iran; the buyer picks where they are. */
export const REQUEST_REGIONS = ["NA", "EU", "AE", "TR", "SE"] as const
const REGION_DEFAULT: Record<Locale, (typeof REQUEST_REGIONS)[number]> = { fa: "EU", en: "NA", sv: "SE", tr: "TR" }
export function requestCountries(locale: Locale, label: (code: string) => string) {
  return { defaultCountry: REGION_DEFAULT[locale], countries: REQUEST_REGIONS.map((code) => ({ code, label: label(code) })) }
}
