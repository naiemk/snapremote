import "server-only"
import { ApiError, apiJson } from "./session"

/** The only place the backoffice talks to the catalog API. Calls carry the signed-in staff session. */
export type Locale = "en" | "sv" | "fa" | "tr"
export const LOCALES: Locale[] = ["en", "sv", "fa", "tr"]
export type LText = Partial<Record<Locale, string>>
export type Image = { id: string; alt: LText; urls: Record<string, string> }
export type Variant = { id: string; sku: string; name: LText; weightG: number | null; active: boolean; prices: { priceListId: string; amountMinor: number; currency: string }[] }
export type Product = {
  id: string
  slug: string
  categoryId: string | null
  status: "draft" | "published" | "archived"
  unit: string
  perishable: boolean
  essential: boolean
  restricted: boolean
  version: number
  translations: { locale: Locale; name: string; description: string | null; approved: boolean }[]
  countries: string[]
  variants: Variant[]
  images: Image[]
}
export type ProductSummary = {
  id: string
  slug: string
  status: Product["status"]
  restricted: boolean
  names: LText
  countries: string[]
  variantCount: number
  thumb: Image | null
  priceFrom: { amountMinor: number; currency: string } | null
  updatedAt: string
}
export type Category = { id: string; slug: string; name: LText }
export type PriceList = { id: string; name: string; currency: string; countryCode: string | null; status: string }

export class CatalogApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export const publicApiBase = () => (process.env.PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? "").replace(/\/$/, "")
/** Kept for callers: the session (or the DEV_MODE token) is resolved per request in lib/session.ts. */
export const hasToken = () => true

async function send<T>(method: string, path: string, body?: BodyInit | object): Promise<T> {
  try {
    return await apiJson<T>(method, path, body)
  } catch (e) {
    if (e instanceof ApiError) throw new CatalogApiError(e.status, e.message)
    throw e
  }
}

export const api = {
  listProducts: (q: { q?: string; status?: string }) => {
    const qs = new URLSearchParams({ limit: "100" })
    if (q.q) qs.set("q", q.q)
    if (q.status) qs.set("status", q.status)
    return send<{ products: ProductSummary[]; total: number }>("GET", `/v1/admin/products?${qs}`)
  },
  getProduct: (id: string) => send<Product>("GET", `/v1/admin/products/${encodeURIComponent(id)}`),
  createProduct: (b: object) => send<Product>("POST", "/v1/admin/products", b),
  updateProduct: (id: string, b: object) => send<Product>("PATCH", `/v1/admin/products/${encodeURIComponent(id)}`, b),
  publish: (id: string) => send<Product>("POST", `/v1/admin/products/${encodeURIComponent(id)}/publish`),
  unpublish: (id: string) => send<Product>("POST", `/v1/admin/products/${encodeURIComponent(id)}/unpublish`),
  archive: (id: string) => send<Product>("DELETE", `/v1/admin/products/${encodeURIComponent(id)}`),
  createVariant: (id: string, b: object) => send<Variant>("POST", `/v1/admin/products/${encodeURIComponent(id)}/variants`, b),
  setPrice: (variantId: string, priceListId: string, amountMinor: number) =>
    send<Variant>("PUT", `/v1/admin/variants/${encodeURIComponent(variantId)}/prices/${encodeURIComponent(priceListId)}`, { amountMinor }),
  listCategories: async () => (await send<{ categories: Category[] }>("GET", "/v1/admin/categories")).categories,
  listPriceLists: async () => (await send<{ priceLists: PriceList[] }>("GET", "/v1/admin/price-lists")).priceLists,
  uploadMedia: (form: FormData) => send<{ id: string }>("POST", "/v1/admin/media", form),
  deleteMedia: (id: string) => send<{ id: string }>("DELETE", `/v1/admin/media/${encodeURIComponent(id)}`),
  setProductMedia: (id: string, mediaIds: string[]) => send<Product>("PUT", `/v1/admin/products/${encodeURIComponent(id)}/media`, { mediaIds }),
}
