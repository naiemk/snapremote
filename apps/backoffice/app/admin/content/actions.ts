"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const LOCALES = ["en", "sv", "fa", "tr"] as const
const perLocale = (fd: FormData, prefix: string) => Object.fromEntries(LOCALES.map((l) => [l, s(fd, `${prefix}_${l}`)]).filter(([, v]) => v))
/** datetime-local (UTC) -> ISO, or null when blank (clears the field). */
const when = (fd: FormData, k: string) => (s(fd, k) ? `${s(fd, k).slice(0, 16)}:00.000Z` : null)

function payload(fd: FormData) {
  return {
    slug: s(fd, "slug"),
    title: perLocale(fd, "title"),
    summary: perLocale(fd, "summary"),
    body: perLocale(fd, "body"),
    heroEmoji: s(fd, "heroEmoji") || null,
    countryCodes: s(fd, "countries").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean),
    status: s(fd, "status") === "published" ? "published" : "draft",
    publishAt: when(fd, "publishAt"),
    unpublishAt: when(fd, "unpublishAt"),
    deadlineAt: when(fd, "deadlineAt"),
    productIds: s(fd, "products").split(/[\s,]+/).filter(Boolean),
  }
}

export async function saveContentPage(_: ActionResult, fd: FormData) {
  return run(async () => {
    const id = s(fd, "id")
    if (id) await apiJson("PATCH", `/v1/admin/content-pages/${encodeURIComponent(id)}`, payload(fd))
    else await apiJson("POST", "/v1/admin/content-pages", { kind: s(fd, "kind") === "page" ? "page" : "occasion", ...payload(fd) })
    revalidatePath("/admin/content")
  })
}

export async function deleteContentPage(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("DELETE", `/v1/admin/content-pages/${enc(fd, "id")}`)
    revalidatePath("/admin/content")
  })
}
