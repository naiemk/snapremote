"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../../lib/session"
import { run } from "../../../../lib/action"
import { enc } from "../../../../lib/action"
import type { ActionResult } from "../../../../components/action-form"

/** Amount fields are decimal major units ("12.50"); converted to integer minor units here (2 decimals). */
function minor(v: string): number | undefined {
  const s = v.trim()
  if (s === "") return undefined
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error("Invalid amount")
  const [a = "0", b = ""] = s.split(".")
  return Number(a) * 100 + Number(b.padEnd(2, "0"))
}

export async function proposeEntry(_: ActionResult, fd: FormData) {
  return run(async () => {
    const key = String(fd.get("idempotencyKey") ?? "")
    const lines = [1, 2].map((i) => {
      const debitMinor = minor(String(fd.get(`debit${i}`) ?? ""))
      const creditMinor = minor(String(fd.get(`credit${i}`) ?? ""))
      return { account: String(fd.get(`account${i}`) ?? "").trim(), ...(debitMinor !== undefined ? { debitMinor } : {}), ...(creditMinor !== undefined ? { creditMinor } : {}) }
    })
    const r = await apiJson<{ entry: { state: string } }>("POST", "/v1/ledger/manual-entries", { currency: String(fd.get("currency") ?? "USD"), memo: String(fd.get("memo") ?? ""), lines, idempotencyKey: key }, { "idempotency-key": key })
    revalidatePath("/admin/finance/manual-entries")
    return r.entry.state
  })
}

export async function approveEntry(_: ActionResult, fd: FormData) {
  return run(async () => {
    const key = String(fd.get("idempotencyKey") ?? "")
    await apiJson("POST", `/v1/ledger/manual-entries/${enc(fd, "id")}/approve`, { idempotencyKey: key }, { "idempotency-key": key })
    revalidatePath("/admin/finance/manual-entries")
  })
}
