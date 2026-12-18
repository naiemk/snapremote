"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const lines = (v: string) => v.split("\n").map((l) => l.trim()).filter(Boolean)

/** "US USD 6500" per line. */
function parsePrices(raw: string) {
  return lines(raw).map((l) => {
    const [countryCode, currency, minor] = l.split(/\s+/)
    return { countryCode: (countryCode ?? "").toUpperCase(), currency: (currency ?? "").toUpperCase(), priceMinor: Number(minor) }
  })
}
/** "VARIANT_ID QTY [core|flexible] [unitCostIrr]" per line. */
function parseItems(raw: string) {
  return lines(raw).map((l) => {
    const [variantId, qty, kind, cost] = l.split(/\s+/)
    return { variantId, qty: Number(qty), kind: kind === "flexible" ? "flexible" : "core", ...(cost ? { unitCostIrr: Number(cost) } : {}) }
  })
}

export async function createPackage(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", "/v1/admin/packages", {
      slug: s(fd, "slug"),
      name: { en: s(fd, "name") },
      size: s(fd, "size"),
      tier: s(fd, "tier"),
      cadence: s(fd, "cadence"),
      prices: parsePrices(s(fd, "prices")),
    })
    revalidatePath("/admin/packages")
  })
}
export async function publishPackage(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/admin/packages/${enc(fd, "id")}/publish`)
    revalidatePath("/admin/packages")
  })
}
export async function unpublishPackage(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/admin/packages/${enc(fd, "id")}/unpublish`)
    revalidatePath("/admin/packages")
  })
}
export async function createVersion(_: ActionResult, fd: FormData) {
  return run(async () => {
    const notes = s(fd, "notes")
    await apiJson("POST", `/v1/admin/packages/${enc(fd, "id")}/versions`, {
      weekStart: s(fd, "weekStart"),
      ...(notes ? { notes: { en: notes } } : {}),
      items: parseItems(s(fd, "items")),
    })
    revalidatePath("/admin/packages")
  })
}
export async function publishVersion(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/admin/package-versions/${enc(fd, "id")}/publish`)
    revalidatePath("/admin/packages")
  })
}
export async function unpublishVersion(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/admin/package-versions/${enc(fd, "id")}/unpublish`)
    revalidatePath("/admin/packages")
  })
}
