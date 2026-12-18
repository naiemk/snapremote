"use server"
import { revalidatePath } from "next/cache"
import { fromDecimalString } from "@snapremote/money"
import { ApiError, apiJson } from "../../../lib/session"
import { getT } from "../../../lib/locale"
import { money } from "../../../lib/fmt"
import type { ActionResult } from "../../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

/** Issue wallet credit (issue_wallet_credit). The role limit comes back as a 403 and is shown as such. */
export async function issueCredit(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const { t } = await getT()
  const userId = s(fd, "userId")
  const currency = s(fd, "currency")
  let minor: bigint
  try {
    minor = fromDecimalString(s(fd, "amount"), currency).amountMinor
  } catch {
    return { error: t("bo.wallet.bad") }
  }
  if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) return { error: t("bo.wallet.bad") }
  const kind = s(fd, "kind") === "promo" ? "promo" : "care"
  const body: Record<string, unknown> = { userId, currency, amountMinor: Number(minor), reason: s(fd, "reason"), kind }
  if (s(fd, "orderId")) body.orderId = s(fd, "orderId")
  if (s(fd, "careIssueId")) body.careIssueId = s(fd, "careIssueId")
  if (kind === "promo") {
    const d = new Date(`${s(fd, "expiresAt")}T23:59:59Z`)
    if (Number.isNaN(d.getTime())) return { error: t("bo.wallet.badExpiry") }
    body.expiresAt = d.toISOString()
  }
  try {
    const r = await apiJson<{ balanceMinor: number }>("POST", "/v1/ops/wallet/credits", body, { "idempotency-key": s(fd, "idempotencyKey") })
    revalidatePath(`/ops/customers/${userId}`)
    return { message: t("bo.wallet.ok", { balance: money(r.balanceMinor, currency) }) }
  } catch (e) {
    if (e instanceof ApiError) {
      const detail = `${e.message}${e.code ? ` (${e.code})` : ""}`
      return { error: e.status === 403 ? t("bo.wallet.limit", { detail }) : detail }
    }
    throw e
  }
}
