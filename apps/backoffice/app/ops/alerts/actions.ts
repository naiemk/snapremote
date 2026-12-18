"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const key = (fd: FormData) => ({ "idempotency-key": s(fd, "idempotencyKey") })

export async function ackAlert(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/ops/alerts/${enc(fd, "id")}/ack`, {}, key(fd))
    revalidatePath("/ops/alerts")
  })
}

export async function snoozeAlert(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/ops/alerts/${enc(fd, "id")}/snooze`, { minutes: Number(s(fd, "minutes")) }, key(fd))
    revalidatePath("/ops/alerts")
  })
}

export async function resolveAlert(_: ActionResult, fd: FormData) {
  return run(async () => {
    const body: Record<string, string> = { resolution: s(fd, "resolution") === "wont_fix" ? "wont_fix" : "fixed" }
    if (s(fd, "note")) body.note = s(fd, "note")
    await apiJson("POST", `/v1/ops/alerts/${enc(fd, "id")}/resolve`, body, key(fd))
    revalidatePath("/ops/alerts")
  })
}

export async function evaluateNow(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", "/v1/ops/alerts/evaluate", {}, key(fd))
    revalidatePath("/ops/alerts")
  })
}
