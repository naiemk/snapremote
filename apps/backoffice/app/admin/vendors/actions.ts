"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const slugs = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean)

export async function createVendor(_: ActionResult, fd: FormData) {
  return run(async () => {
    const handle = s(fd, "contactHandle")
    await apiJson("POST", "/v1/admin/vendors", {
      name: s(fd, "name"),
      countryCode: s(fd, "countryCode"),
      channel: s(fd, "channel") || "phone",
      areaSlugs: slugs(s(fd, "areaSlugs")),
      reliabilityScore: Number(s(fd, "reliabilityScore") || "50"),
      ...(handle ? { contactHandle: handle } : {}),
    })
    revalidatePath("/admin/vendors")
  })
}

export async function setVendorActive(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("PATCH", `/v1/admin/vendors/${enc(fd, "id")}`, { active: s(fd, "active") === "1" })
    revalidatePath("/admin/vendors")
  })
}

export async function setVendorReliability(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("PATCH", `/v1/admin/vendors/${enc(fd, "id")}`, { reliabilityScore: Number(s(fd, "reliabilityScore")), areaSlugs: slugs(s(fd, "areaSlugs")) })
    revalidatePath("/admin/vendors")
  })
}
