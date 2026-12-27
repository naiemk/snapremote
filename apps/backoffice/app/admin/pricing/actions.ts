"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

export async function createPriceList(_: ActionResult, fd: FormData) {
  return run(async () => {
    const cc = s(fd, "countryCode").toUpperCase()
    await apiJson("POST", "/v1/admin/price-lists", { name: s(fd, "name"), currency: s(fd, "currency").toUpperCase(), ...(cc ? { countryCode: cc } : {}) })
    revalidatePath("/admin/pricing")
  })
}
/** Publishes a draft list. Needs pricing:publish (staff, or an agent key the admin granted it). */
export async function publishPriceList(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/admin/price-lists/${enc(fd, "id")}/publish`)
    revalidatePath("/admin/pricing")
  })
}
