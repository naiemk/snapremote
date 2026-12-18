"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../../lib/session"
import { run } from "../../../../lib/action"
import type { ActionResult } from "../../../../components/action-form"

export async function closePeriod(_: ActionResult, fd: FormData) {
  return run(async () => {
    const key = String(fd.get("idempotencyKey") ?? "")
    const note = String(fd.get("note") ?? "").trim()
    await apiJson("POST", "/v1/ledger/periods/close", { periodEnd: String(fd.get("periodEnd") ?? ""), ...(note ? { note } : {}), idempotencyKey: key }, { "idempotency-key": key })
    revalidatePath("/admin/finance/periods")
  })
}
