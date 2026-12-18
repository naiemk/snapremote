"use server"
import { revalidatePath } from "next/cache"
import { fromDecimalString } from "@snapremote/money"
import { apiJson } from "../../../lib/session"
import { getT } from "../../../lib/locale"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const key = (fd: FormData) => ({ "idempotency-key": s(fd, "idempotencyKey") })
const done = (id: string) => {
  revalidatePath(`/ops/care/${id}`)
  revalidatePath("/ops/care")
}

export async function triageIssue(_: ActionResult, fd: FormData) {
  return run(async () => {
    const body: Record<string, string> = {}
    if (s(fd, "status")) body.status = s(fd, "status")
    if (s(fd, "category")) body.category = s(fd, "category")
    await apiJson("POST", `/v1/ops/care/issues/${enc(fd, "id")}/triage`, body, key(fd))
    done(s(fd, "id"))
  })
}

export async function replyIssue(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/ops/care/issues/${enc(fd, "id")}/reply`, { body: s(fd, "body"), internal: fd.get("internal") === "on" }, key(fd))
    done(s(fd, "id"))
  })
}

export async function resolveIssue(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const { t } = await getT()
  let bad = false
  const out = await run(async () => {
    const resolution = s(fd, "resolution")
    const body: Record<string, unknown> = { resolution, note: s(fd, "note") }
    if (s(fd, "buyerMessage")) body.buyerMessage = s(fd, "buyerMessage")
    if (resolution === "refund") {
      // The currency comes from the server, never from the form.
      const issue = await apiJson<{ order: { currency: string } }>("GET", `/v1/ops/care/issues/${enc(fd, "id")}`)
      try {
        body.amountMinor = Number(fromDecimalString(s(fd, "amount"), issue.order.currency).amountMinor)
      } catch {
        bad = true
        return
      }
    }
    const r = await apiJson<{ refund: { state: string } | null }>("POST", `/v1/ops/care/issues/${enc(fd, "id")}/resolve`, body, key(fd))
    done(s(fd, "id"))
    return r.refund ? t("bo.care.refundOk") : t("bo.care.resolved")
  })
  return bad ? { error: t("bo.ops.refundBadAmount") } : out
}
