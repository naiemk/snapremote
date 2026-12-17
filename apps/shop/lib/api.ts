import { cookies } from "next/headers"
import type { Locale } from "@snapremote/i18n"
import { COUNTRY_CODES, COUNTRY_COOKIE, type CountryCode } from "./countries"

/** Shared catalog client for the shop. Server components only. */
export type Money = { amountMinor: string | number; currency: string }
export type CatalogImage = { id: string; alt: Record<string, string>; urls: Record<string, string> }
export type CatalogVariant = { id: string; sku: string; name: string | null; weightG: number | null; price: Money }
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
}
export type CatalogCategory = { id: string; parentId: string | null; slug: string; name: string; productCount: number }

const apiBase = () => (process.env.INTERNAL_API_URL ?? process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "")
/** Browser-reachable API origin for media URLs. */
const publicBase = () => (process.env.PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? "").replace(/\/$/, "")

async function get<T>(path: string, params: Record<string, string | number | undefined>): Promise<T | null> {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v))
  const res = await fetch(`${apiBase()}${path}?${qs}`, { cache: "no-store", signal: AbortSignal.timeout(5000) })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`catalog request failed: ${res.status}`)
  return (await res.json()) as T
}

const DEFAULT_COUNTRY: Record<Locale, CountryCode> = { en: "US", sv: "SE", fa: "IR", tr: "TR" }

/** Country from the picker cookie, else the locale's home market. */
export async function getCountry(locale: Locale): Promise<CountryCode> {
  const v = (await cookies()).get(COUNTRY_COOKIE)?.value
  return (COUNTRY_CODES as readonly string[]).includes(v ?? "") ? (v as CountryCode) : DEFAULT_COUNTRY[locale]
}

export async function listCategories(country: string, locale: Locale) {
  return (await get<{ categories: CatalogCategory[] }>("/v1/catalog/categories", { country, locale }))?.categories ?? []
}
export async function listProducts(country: string, locale: Locale, opts: { category?: string; q?: string; limit?: number } = {}) {
  return (await get<{ products: CatalogProduct[]; total: number }>("/v1/catalog/products", { country, locale, ...opts })) ?? { products: [], total: 0 }
}
export async function getProduct(country: string, locale: Locale, slug: string) {
  return get<CatalogProduct>(`/v1/catalog/products/${encodeURIComponent(slug)}`, { country, locale })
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
