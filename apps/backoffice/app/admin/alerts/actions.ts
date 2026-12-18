"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const FIELDS = ["orderStuckMinutes", "refundStuckMinutes", "orphanPaymentMinutes", "careOpenHours", "trialBalanceToleranceMinor"] as const

export async function saveThresholds(_: ActionResult, fd: FormData) {
  return run(async () => {
    const body: Record<string, number> = {}
    for (const f of FIELDS) {
      const v = String(fd.get(f) ?? "").trim()
      if (v !== "") body[f] = Number(v)
    }
    await apiJson("POST", "/v1/admin/alerts/thresholds", body, { "idempotency-key": String(fd.get("idempotencyKey") ?? "") })
    revalidatePath("/admin/alerts")
  })
}
