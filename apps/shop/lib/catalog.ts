import type { Locale } from "@snapremote/i18n"
import { getEnabledCountries, type CountryCode } from "./countries"
import { getRegion } from "./regions"

/** Shared catalog client for the shop. Server components only. */
export type Money = { amountMinor: string | number; currency: string }
export type CatalogImage = { id: string; alt: Record<string, string>; urls: Record<string, string> }
export type CatalogVariant = { id: string; sku: string; name: string | null; weightG: number | null; price: Money; compareAt?: Money | null }
export type CatalogProduct = {
  id: string
  slug: string
  name: string
  description: string | null
  unit: string
  perishable: boolean
  category: { id: string; slug: string; name: string } | null
  images: CatalogImage[]
  variants: CatalogVariant[]
  priceFrom: Money
  compareAtFrom?: Money | null
  discountPct?: number | null
}
export type CatalogCategory = { id: string; parentId: string | null; slug: string; name: string; productCount: number }

const apiBase = () => (process.env.INTERNAL_API_URL ?? process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "")
/** Browser-reachable API origin for media URLs. */
const publicBase = () => (process.env.PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? "").replace(/\/$/, "")

export async function get<T>(path: string, params: Record<string, string | number | undefined>): Promise<T | null> {
  const qs = new URLSearchParams()
  // One catalog; the buyer's region only drives optional per-region hiding in the API.
  if (params.region === undefined && params.country !== undefined) params = { ...params, region: await getRegion((params.locale as Locale | undefined) ?? "en") }
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v))
  const res = await fetch(`${apiBase()}${path}?${qs}`, { cache: "no-store", signal: AbortSignal.timeout(5000) })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`catalog request failed: ${res.status}`)
  return (await res.json()) as T
}

/**
 * The catalog country is always Iran: there is one catalog and every order is delivered there.
 * Null only when Iran is not enabled (the delivery kill switch) or the API is down, so the catalog is empty.
 */
export async function getCountry(_locale: Locale): Promise<CountryCode | null> {
  return (await getEnabledCountries()).includes("IR") ? "IR" : null
}

export async function listCategories(country: string | null, locale: Locale) {
  if (!country) return []
  return (await get<{ categories: CatalogCategory[] }>("/v1/catalog/categories", { country, locale }))?.categories ?? []
}
export async function listProducts(country: string | null, locale: Locale, opts: { category?: string; q?: string; limit?: number; onSale?: "true"; sort?: "discount" } = {}) {
  if (!country) return { products: [] as CatalogProduct[], total: 0 }
  return (await get<{ products: CatalogProduct[]; total: number }>("/v1/catalog/products", { country, locale, ...opts })) ?? { products: [], total: 0 }
}
export async function getProduct(country: string | null, locale: Locale, slug: string) {
  if (!country) return null
  return get<CatalogProduct>(`/v1/catalog/products/${encodeURIComponent(slug)}`, { country, locale })
}

export type ProductReviews = { count: number; average: number | null; reviews: { id: string; rating: number; comment: string | null; authorName: string | null; createdAt: string }[] }
/** Published reviews only; an API failure just hides the section. */
export async function getProductReviews(slug: string, country: string | null): Promise<ProductReviews> {
  if (!country) return { count: 0, average: null, reviews: [] }
  const r = await get<ProductReviews>(`/v1/products/${encodeURIComponent(slug)}/reviews`, { country, limit: 10 }).catch(() => null)
  return r ?? { count: 0, average: null, reviews: [] }
}

export function mediaSrc(image: CatalogImage | undefined, size: "320" | "640" | "1280"): string | null {
  const u = image?.urls[size]
  return u ? `${publicBase()}${u}` : null
}

export function formatMoney(m: Money, locale: Locale): string {
  const major = Number(m.amountMinor) / 100
  const tag = { en: "en-US", sv: "sv-SE", fa: "fa-IR", tr: "tr-TR" }[locale]
  return new Intl.NumberFormat(tag, { style: "currency", currency: m.currency }).format(major)
}

export type CatalogPackage = import("@snapremote/schemas").PublicPackage
export async function listPackages(country: string | null, locale: Locale) {
  if (!country) return []
  return (await get<{ packages: CatalogPackage[] }>("/v1/packages", { country, locale }))?.packages ?? []
}
export async function getPackage(country: string | null, locale: Locale, slug: string) {
  if (!country) return null
  return get<CatalogPackage>(`/v1/packages/${encodeURIComponent(slug)}`, { country, locale })
}
