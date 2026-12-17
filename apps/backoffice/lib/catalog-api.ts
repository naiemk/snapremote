/**
 * The only place the backoffice talks to the catalog API. It authenticates with a static
 * staff token for now; swap `authHeaders()` for the signed-in session when staff sign-in lands.
 */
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

const base = () => (process.env.INTERNAL_API_URL ?? process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "")
export const publicApiBase = () => (process.env.PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? "").replace(/\/$/, "")
export const hasToken = () => Boolean(process.env.BACKOFFICE_API_TOKEN)

function authHeaders(): Record<string, string> {
  const token = process.env.BACKOFFICE_API_TOKEN
  if (!token) throw new CatalogApiError(401, "BACKOFFICE_API_TOKEN is not set")
  return { authorization: `Bearer ${token}` }
}

async function send<T>(method: string, path: string, body?: BodyInit | object): Promise<T> {
  const isForm = body instanceof FormData
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: { ...authHeaders(), ...(body && !isForm ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    cache: "no-store",
  })
  if (!res.ok) {
    const p = (await res.json().catch(() => ({}))) as { title?: string; detail?: string }
    throw new CatalogApiError(res.status, p.detail ?? p.title ?? `API error ${res.status}`)
  }
  return (await res.json()) as T
}

export const api = {
  listProducts: (q: { q?: string; status?: string }) => {
    const qs = new URLSearchParams({ limit: "100" })
    if (q.q) qs.set("q", q.q)
    if (q.status) qs.set("status", q.status)
    return send<{ products: ProductSummary[]; total: number }>("GET", `/v1/admin/products?${qs}`)
  },
  getProduct: (id: string) => send<Product>("GET", `/v1/admin/products/${id}`),
  createProduct: (b: object) => send<Product>("POST", "/v1/admin/products", b),
  updateProduct: (id: string, b: object) => send<Product>("PATCH", `/v1/admin/products/${id}`, b),
  publish: (id: string) => send<Product>("POST", `/v1/admin/products/${id}/publish`),
  unpublish: (id: string) => send<Product>("POST", `/v1/admin/products/${id}/unpublish`),
  archive: (id: string) => send<Product>("DELETE", `/v1/admin/products/${id}`),
  createVariant: (id: string, b: object) => send<Variant>("POST", `/v1/admin/products/${id}/variants`, b),
  setPrice: (variantId: string, priceListId: string, amountMinor: number) =>
    send<Variant>("PUT", `/v1/admin/variants/${variantId}/prices/${priceListId}`, { amountMinor }),
  listCategories: async () => (await send<{ categories: Category[] }>("GET", "/v1/admin/categories")).categories,
  listPriceLists: async () => (await send<{ priceLists: PriceList[] }>("GET", "/v1/admin/price-lists")).priceLists,
  uploadMedia: (form: FormData) => send<{ id: string }>("POST", "/v1/admin/media", form),
  deleteMedia: (id: string) => send<{ id: string }>("DELETE", `/v1/admin/media/${id}`),
  setProductMedia: (id: string, mediaIds: string[]) => send<Product>("PUT", `/v1/admin/products/${id}/media`, { mediaIds }),
}
