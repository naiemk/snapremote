"use server"
import { revalidatePath } from "next/cache"
import { fromDecimalString } from "@snapremote/money"
import { ApiError, apiJson } from "../../lib/session"
import { getT } from "../../lib/locale"
import { enc, run } from "../../lib/action"
import type { ActionResult } from "../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const done = (orderId: string) => revalidatePath(`/ops/orders/${orderId}`)

export async function claimDelivery(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/fulfillment/deliveries/${enc(fd, "deliveryId")}/claim`)
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
export async function releaseDelivery(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/fulfillment/deliveries/${enc(fd, "deliveryId")}/release`)
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
export async function advanceDelivery(_: ActionResult, fd: FormData) {
  return run(async () => {
    const note = s(fd, "note")
    await apiJson("POST", `/v1/fulfillment/deliveries/${enc(fd, "deliveryId")}/advance`, { to: s(fd, "to"), ...(note ? { note } : {}) })
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
export async function recordSubstitution(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/fulfillment/order-items/${enc(fd, "itemId")}/substitution`, { substituteVariantId: s(fd, "variantId") })
    done(s(fd, "orderId"))
  })
}
export async function issueTracking(_: ActionResult, fd: FormData) {
  return run(async () => {
    const r = await apiJson<{ path: string }>("POST", `/v1/fulfillment/deliveries/${enc(fd, "deliveryId")}/tracking-token`)
    return r.path
  })
}
export async function cancelOrder(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/ops/orders/${enc(fd, "orderId")}/cancel`, { reason: s(fd, "reason") })
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}

export async function refundPayment(_: ActionResult, fd: FormData) {
  const t = await getT()
  return run(async () => {
    const currency = s(fd, "currency")
    let minor: bigint
    try {
      minor = fromDecimalString(s(fd, "amount"), currency).amountMinor
    } catch {
      throw new ApiError(400, t.t("bo.ops.refundBadAmount"), "invalid_amount")
    }
    if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new ApiError(400, t.t("bo.ops.refundBadAmount"), "invalid_amount")
    const deliveryId = s(fd, "deliveryId")
    const r = await apiJson<{ replayed: boolean }>(
      "POST",
      `/v1/payments/${enc(fd, "paymentId")}/refunds`,
      { amountMinor: Number(minor), reason: s(fd, "reason"), ...(deliveryId ? { deliveryId } : {}) },
      { "idempotency-key": s(fd, "idempotencyKey") },
    )
    done(s(fd, "orderId"))
    return t.t(r.replayed ? "bo.ops.refundReplayed" : "bo.ops.refundDone")
  })
}
