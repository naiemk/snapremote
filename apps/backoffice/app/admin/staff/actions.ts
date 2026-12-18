"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

export async function createStaff(_: ActionResult, fd: FormData) {
  return run(async () => {
    const roles = fd.getAll("roles").map(String)
    const name = s(fd, "name")
    await apiJson("POST", "/v1/admin/staff", { email: s(fd, "email"), ...(name ? { name } : {}), roles, password: String(fd.get("password") ?? "") })
    revalidatePath("/admin/staff")
  })
}
export async function archiveStaff(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/admin/staff/${enc(fd, "id")}/archive`)
    revalidatePath("/admin/staff")
  })
}
