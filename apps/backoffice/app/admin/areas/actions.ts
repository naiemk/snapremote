"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

export async function setAreaActive(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("PATCH", `/v1/admin/service-areas/${enc(fd, "id")}`, { active: s(fd, "active") === "1" })
    revalidatePath("/admin/areas")
  })
}

/** Replaces delivery days: ticked weekdays share one cutoff and lead time. */
export async function setDays(_: ActionResult, fd: FormData) {
  return run(async () => {
    const cutoffTime = s(fd, "cutoff") || "12:00"
    const leadDays = Number(s(fd, "lead") || "1")
    const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => fd.get(`d${d}`)).map((weekday) => ({ weekday, cutoffTime, leadDays, active: true }))
    await apiJson("PUT", `/v1/admin/service-areas/${enc(fd, "id")}/delivery-days`, { days })
    revalidatePath("/admin/areas")
  })
}
