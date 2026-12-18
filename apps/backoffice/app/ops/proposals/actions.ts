"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const key = (fd: FormData) => ({ "idempotency-key": s(fd, "idempotencyKey") })

async function decide(fd: FormData, verb: "approve" | "reject") {
  const body: Record<string, string> = {}
  if (s(fd, "note")) body.note = s(fd, "note")
  await apiJson("POST", `/v1/ops/proposals/${enc(fd, "id")}/${verb}`, body, key(fd))
  revalidatePath("/ops/proposals")
}

export async function approveProposal(_: ActionResult, fd: FormData) {
  return run(() => decide(fd, "approve"))
}

export async function rejectProposal(_: ActionResult, fd: FormData) {
  return run(() => decide(fd, "reject"))
}
