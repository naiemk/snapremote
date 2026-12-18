"use server"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { api, CatalogApiError, type Product } from "../../../lib/catalog-api"
import { ApiError, apiCall } from "../../../lib/session"
import { run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const LOCALES = ["en", "sv", "fa", "tr"] as const
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const wrap = async <T,>(fn: () => Promise<T>) => {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof CatalogApiError) throw new ApiError(e.status, e.message)
    throw e
  }
}
const translations = (fd: FormData) =>
  LOCALES.filter((l) => s(fd, `name_${l}`)).map((locale) => ({ locale, name: s(fd, `name_${locale}`), description: s(fd, `desc_${locale}`) || null, approved: true }))
const bits = (fd: FormData) => ({
  unit: s(fd, "unit") || "pcs",
  perishable: fd.get("perishable") === "on",
  essential: fd.get("essential") === "on",
  countries: fd.getAll("countries").map(String),
  translations: translations(fd),
})
const touch = (id: string) => {
  revalidatePath(`/admin/catalog/${id}`)
  revalidatePath("/admin/catalog")
}

export async function createProduct(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const r = await run(async () => {
    const sku = s(fd, "sku")
    const p = await wrap(() => api.createProduct({ slug: s(fd, "slug"), ...bits(fd), variants: sku ? [{ sku, name: {}, active: true }] : [] }))
    touch(p.id)
    return p.id
  })
  if (r?.message) redirect(`/admin/catalog/${r.message}`)
  return r
}
export async function updateProduct(_: ActionResult, fd: FormData) {
  return run(async () => {
    const id = s(fd, "id")
    await wrap(() => api.updateProduct(id, bits(fd)))
    touch(id)
  })
}
export async function setStatus(_: ActionResult, fd: FormData) {
  return run(async () => {
    const id = s(fd, "id")
    const to = s(fd, "to")
    await wrap<Product>(() => (to === "publish" ? api.publish(id) : to === "unpublish" ? api.unpublish(id) : api.archive(id)))
    touch(id)
  })
}
export async function addVariant(_: ActionResult, fd: FormData) {
  return run(async () => {
    const id = s(fd, "id")
    const w = s(fd, "weightG")
    await wrap(() => api.createVariant(id, { sku: s(fd, "sku"), name: {}, active: true, ...(w ? { weightG: Number(w) } : {}) }))
    touch(id)
  })
}
export async function setPrice(_: ActionResult, fd: FormData) {
  return run(async () => {
    const amount = Math.round(Number(s(fd, "amount").replace(",", ".")) * 100)
    if (!Number.isFinite(amount) || amount < 0) throw new ApiError(400, "Invalid amount", "validation_error")
    await wrap(() => api.setPrice(s(fd, "variantId"), s(fd, "priceListId"), amount))
    touch(s(fd, "id"))
  })
}
export async function uploadImage(_: ActionResult, fd: FormData) {
  return run(async () => {
    const file = fd.get("photo")
    if (!(file instanceof File) || file.size === 0) throw new ApiError(400, "Image required", "photo_required")
    const up = new FormData()
    up.set("file", file, file.name || "image.jpg")
    up.set("productId", s(fd, "id"))
    up.set("alt", JSON.stringify(Object.fromEntries(LOCALES.map((l) => [l, s(fd, "alt")]).filter(([, v]) => v))))
    const res = await apiCall("POST", "/v1/admin/media", up)
    if (!res.ok) {
      const p = (await res.json().catch(() => ({}))) as { detail?: string; code?: string }
      throw new ApiError(res.status, p.detail ?? "Upload failed", p.code)
    }
    touch(s(fd, "id"))
  })
}
