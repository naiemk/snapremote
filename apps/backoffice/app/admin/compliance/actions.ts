"use server"
import { revalidatePath } from "next/cache"
import { apiJson, ApiError } from "../../../lib/session"
import { run } from "../../../lib/action"
import { mergeCurrencyLimitMajor, parseSanctionsEntries, type ComplianceSettings } from "@snapremote/schemas"
import type { ActionResult } from "../../../components/action-form"

const key = (fd: FormData) => ({ "idempotency-key": String(fd.get("idempotencyKey") ?? "") })
/** Reads the USD and EUR fields of one limit (EUR field is `<name>EUR`); the form takes decimal major units, the API stores minor units and merges them into the stored per-currency map. */
const limit = (fd: FormData, name: string, prev: Record<string, number> = {}): Record<string, number> =>
  mergeCurrencyLimitMajor(mergeCurrencyLimitMajor(prev, "USD", String(fd.get(name) ?? ""), name), "EUR", String(fd.get(`${name}EUR`) ?? ""), `${name}EUR`)

export async function resolveHit(_: ActionResult, fd: FormData) {
  return run(async () => {
    const id = String(fd.get("id") ?? "")
    const note = String(fd.get("note") ?? "").trim()
    await apiJson("POST", `/v1/admin/compliance/screening/${encodeURIComponent(id)}/resolve`, { decision: String(fd.get("decision") ?? ""), note, idempotencyKey: String(fd.get("idempotencyKey") ?? "") }, key(fd))
    revalidatePath("/admin/compliance")
    revalidatePath("/admin/compliance/screening")
    revalidatePath("/ops/compliance")
  })
}

/** Imports a sanctions list from an uploaded file or pasted CSV/JSON (the file wins when both are given). */
export async function importSanctions(_: ActionResult, fd: FormData) {
  return run(async () => {
    const file = fd.get("file")
    const text = file instanceof File && file.size > 0 ? await file.text() : String(fd.get("entries") ?? "")
    let entries
    try {
      entries = parseSanctionsEntries(text)
    } catch (e) {
      throw new ApiError(400, (e as Error).message)
    }
    const r = await apiJson<{ listName: string; imported: number; deactivated: number }>(
      "POST",
      "/v1/admin/compliance/sanctions/import",
      { listName: String(fd.get("listName") ?? "").trim(), replace: fd.get("replace") === "on", entries, idempotencyKey: String(fd.get("idempotencyKey") ?? "") },
      key(fd),
    )
    revalidatePath("/admin/compliance/sanctions")
    return `${r.listName}: ${r.imported} imported, ${r.deactivated} deactivated`
  })
}

export async function saveLimits(_: ActionResult, fd: FormData) {
  return run(async () => {
    const cur = await apiJson<ComplianceSettings>("GET", "/v1/admin/compliance/settings")
    await apiJson("PUT", "/v1/admin/compliance/settings", {
      requireAttestation: fd.get("requireAttestation") === "on",
      requiredPolicyKinds: cur.requiredPolicyKinds,
      perOrderMinor: limit(fd, "perOrder", cur.perOrderMinor),
      perBuyerPeriodMinor: limit(fd, "perBuyer", cur.perBuyerPeriodMinor),
      perRecipientPeriodMinor: limit(fd, "perRecipient", cur.perRecipientPeriodMinor),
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
