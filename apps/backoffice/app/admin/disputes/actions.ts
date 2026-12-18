"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../lib/session"
import { enc, run } from "../../../lib/action"
import type { ActionResult } from "../../../components/action-form"

async function post(fd: FormData, action: "submit" | "accept" | "evidence", extra: Record<string, unknown> = {}) {
  const key = String(fd.get("idempotencyKey") ?? "")
  const id = enc(fd, "id")
  await apiJson("POST", `/v1/disputes/${id}/${action}`, { ...extra, idempotencyKey: key }, { "idempotency-key": key })
  revalidatePath(`/admin/disputes/${id}`)
  revalidatePath("/admin/disputes")
}

export async function addNote(_: ActionResult, fd: FormData) {
  return run(() => post(fd, "evidence", { kind: String(fd.get("kind") ?? "other"), note: String(fd.get("note") ?? "").trim() }))
}
export async function submitEvidence(_: ActionResult, fd: FormData) {
  return run(() => post(fd, "submit"))
}
export async function acceptDispute(_: ActionResult, fd: FormData) {
  return run(() => post(fd, "accept"))
}
