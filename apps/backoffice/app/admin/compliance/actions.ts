"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const key = (fd: FormData) => ({ "idempotency-key": String(fd.get("idempotencyKey") ?? "") })
const usd = (fd: FormData, name: string): Record<string, number> => {
  const raw = String(fd.get(name) ?? "").trim()
  if (!raw) return {}
  const n = Number(raw)
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${name}: whole number of cents`)
  return { USD: n }
}

export async function resolveHit(_: ActionResult, fd: FormData) {
  return run(async () => {
    const id = String(fd.get("id") ?? "")
    const note = String(fd.get("note") ?? "").trim()
    await apiJson("POST", `/v1/admin/compliance/screening/${encodeURIComponent(id)}/resolve`, { decision: String(fd.get("decision") ?? ""), note, idempotencyKey: String(fd.get("idempotencyKey") ?? "") }, key(fd))
    revalidatePath("/admin/compliance")
  })
}

export async function saveLimits(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("PUT", "/v1/admin/compliance/settings", {
      requireAttestation: fd.get("requireAttestation") === "on",
      perOrderMinor: usd(fd, "perOrder"),
      perBuyerPeriodMinor: usd(fd, "perBuyer"),
      perRecipientPeriodMinor: usd(fd, "perRecipient"),
      periodDays: Number(fd.get("periodDays") ?? 30),
      reason: String(fd.get("reason") ?? "").trim(),
    })
    revalidatePath("/admin/compliance")
  })
}

export async function setGate(_: ActionResult, fd: FormData) {
  return run(async () => {
    const open = String(fd.get("open")) === "1"
    const on = (n: string) => fd.get(n) === "on"
    await apiJson("PUT", "/v1/admin/payments/live-mode", {
      liveMode: open,
      checklist: { counselOpinion: on("counselOpinion"), processorAccount: on("processorAccount"), trademarkCheck: on("trademarkCheck"), fulfillerTerms: on("fulfillerTerms") },
      reason: String(fd.get("reason") ?? "").trim(),
    })
    revalidatePath("/admin/compliance")
  })
}
