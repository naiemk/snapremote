"use server"
import { revalidatePath } from "next/cache"
import { apiJson, ApiError } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const minor = (v: string) => Math.round(Number(v.replace(",", ".")) * 100)

/** Kill switch: countries:write is human-only; the API enforces it, the reason is audited. */
export async function setCountry(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("PATCH", `/v1/admin/countries/${enc(fd, "code")}`, { enabled: s(fd, "enabled") === "1", reason: s(fd, "reason") })
    revalidatePath("/admin/settings")
  })
}

export async function setPricing(_: ActionResult, fd: FormData) {
  return run(async () => {
    const fee = minor(s(fd, "fee"))
    const freeRaw = s(fd, "freeAbove")
    const free = freeRaw === "" ? null : minor(freeRaw)
    if (!Number.isFinite(fee) || fee < 0 || (free !== null && (!Number.isFinite(free) || free < 0))) throw new ApiError(400, "Invalid amount", "validation_error")
    await apiJson("PUT", `/v1/admin/delivery-pricing/${enc(fd, "code")}`, { feeMinor: fee, freeAboveMinor: free })
    revalidatePath("/admin/settings")
  })
}

/** Card rail kill switch: payments:admin is human-only; the reason is audited. */
export async function setCardKill(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("PUT", "/v1/admin/payment-rails/card-kill-switch", { enabled: s(fd, "enabled") === "1", reason: s(fd, "reason") })
    revalidatePath("/admin/settings")
  })
}

export async function setCountryRails(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("PUT", `/v1/admin/payment-rails/countries/${enc(fd, "code")}`, { rails: fd.getAll("rails").map(String), reason: s(fd, "reason") })
    revalidatePath("/admin/settings")
  })
}
