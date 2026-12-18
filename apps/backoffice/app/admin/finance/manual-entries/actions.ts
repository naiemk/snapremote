"use server"
import { fromDecimalString, SUPPORTED_CURRENCIES } from "@snapremote/money"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../../../lib/session"
import { run } from "../../../../lib/action"
import { enc } from "../../../../lib/action"
import type { ActionResult } from "../../../../components/action-form"

/** Amount fields are decimal major units ("12.50"); converted to integer minor units by the currency's exponent. */
function minor(v: string, currency: string): number | undefined {
  const s = v.trim()
  if (s === "") return undefined
  let m: bigint
  try {
    m = fromDecimalString(s, currency).amountMinor
  } catch {
    throw new Error("Invalid amount")
  }
  if (m <= 0n || m > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Invalid amount")
  return Number(m)
}

export async function proposeEntry(_: ActionResult, fd: FormData) {
  return run(async () => {
    const key = String(fd.get("idempotencyKey") ?? "")
    const currency = String(fd.get("currency") ?? "")
    if (!SUPPORTED_CURRENCIES.includes(currency)) throw new Error("Unsupported currency")
    const lines = [1, 2].map((i) => {
      const debitMinor = minor(String(fd.get(`debit${i}`) ?? ""), currency)
      const creditMinor = minor(String(fd.get(`credit${i}`) ?? ""), currency)
      return { account: String(fd.get(`account${i}`) ?? "").trim(), ...(debitMinor !== undefined ? { debitMinor } : {}), ...(creditMinor !== undefined ? { creditMinor } : {}) }
    })
    const r = await apiJson<{ entry: { state: string } }>("POST", "/v1/ledger/manual-entries", { currency, memo: String(fd.get("memo") ?? ""), lines, idempotencyKey: key }, { "idempotency-key": key })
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

export async function rejectEntry(_: ActionResult, fd: FormData) {
  return run(async () => {
    const key = String(fd.get("idempotencyKey") ?? "")
    await apiJson("POST", `/v1/ledger/manual-entries/${enc(fd, "id")}/reject`, { idempotencyKey: key }, { "idempotency-key": key })
    revalidatePath("/admin/finance/manual-entries")
  })
}
