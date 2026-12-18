"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

export async function resumeSubscription(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/ops/subscriptions/${enc(fd, "id")}/resume`, { idempotencyKey: crypto.randomUUID() })
    revalidatePath("/ops/subscriptions")
  })
}
