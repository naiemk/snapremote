"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../../lib/session"
import { run } from "../../../../lib/action"
import type { ActionResult } from "../../../../components/action-form"

export async function runNow(_: ActionResult, fd: FormData) {
  return run(async () => {
    const r = await apiJson<{ run: { id: string; status: string } }>("POST", "/v1/ledger/reconciliation/runs", { idempotencyKey: String(fd.get("idempotencyKey") ?? "") }, { "idempotency-key": String(fd.get("idempotencyKey") ?? "") })
    revalidatePath("/admin/finance/reconciliation")
    return r.run.status
  })
}
