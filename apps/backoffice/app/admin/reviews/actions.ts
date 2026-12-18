"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

export async function moderateReview(_: ActionResult, fd: FormData) {
  return run(async () => {
    const id = String(fd.get("id") ?? "")
    const decision = String(fd.get("decision") ?? "")
    const note = String(fd.get("note") ?? "").trim()
    await apiJson("POST", `/v1/admin/reviews/${encodeURIComponent(id)}/moderate`, { decision, ...(note ? { note } : {}) }, { "idempotency-key": String(fd.get("idempotencyKey") ?? "") })
    revalidatePath("/admin/reviews")
  })
}
