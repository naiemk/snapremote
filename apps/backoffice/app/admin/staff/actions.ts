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

/** Mints an API key as the signed-in staff member: it may hold human-only scopes this user holds. The secret is shown once. */
export async function createKey(_: ActionResult, fd: FormData) {
  return run(async () => {
    const days = Math.max(1, Math.min(90, Number(s(fd, "days")) || 90))
    const scopes = fd.getAll("scopes").map(String)
    const idem = s(fd, "idempotencyKey") || crypto.randomUUID()
    const out = await apiJson<{ token: string }>(
      "POST",
      "/v1/admin/tokens",
      { name: s(fd, "name"), scopes, expiresAt: new Date(Date.now() + days * 86_400_000).toISOString() },
      { "idempotency-key": idem },
    )
    revalidatePath("/admin/staff")
    return out.token
  })
}
export async function revokeKey(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("DELETE", `/v1/admin/tokens/${enc(fd, "id")}`)
    revalidatePath("/admin/staff")
  })
}
