"use server"
import { randomUUID } from "node:crypto"
import { revalidatePath } from "next/cache"
import { fromDecimalString } from "@snapremote/money"
import { ApiError, apiJson } from "../../lib/session"
import { getT } from "../../lib/locale"
import { enc, run } from "../../lib/action"
import type { ActionResult } from "../../components/action-form"
import type { RefundResult } from "../../components/refund-form"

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type PaymentView = { id: string; orderId: string; currency: string; refundableMinor: number }

export async function refundPayment(_: RefundResult, fd: FormData): Promise<RefundResult> {
  const { t } = await getT()
  const values = { amount: s(fd, "amount"), reason: s(fd, "reason"), deliveryId: s(fd, "deliveryId") }
  const key = s(fd, "idempotencyKey")
  const fail = (error: string, rotate = false): RefundResult => ({ error, values, key: rotate ? randomUUID() : key })
  if (!UUID.test(key)) return fail(t("bo.ops.refundBadKey"), true)
  try {
    // Currency and refundable amount come from the server, never from the form.
    const payment = await apiJson<PaymentView>("GET", `/v1/payments/${enc(fd, "paymentId")}`)
    if (payment.orderId !== s(fd, "orderId")) return fail(t("bo.ops.refundBadKey"), true)
    let minor: bigint
    try {
      minor = fromDecimalString(values.amount, payment.currency).amountMinor
    } catch {
      return fail(t("bo.ops.refundBadAmount"))
    }
    if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) return fail(t("bo.ops.refundBadAmount"))
    if (minor > BigInt(payment.refundableMinor)) return fail(t("bo.ops.refundTooMuch"))
    const r = await apiJson<{ refund: { state: "pending" | "succeeded" | "failed" } }>(
      "POST",
      `/v1/payments/${payment.id}/refunds`,
      { amountMinor: Number(minor), reason: values.reason, ...(values.deliveryId ? { deliveryId: values.deliveryId } : {}) },
      { "idempotency-key": key },
    )
    done(s(fd, "orderId"))
    const st = r.refund.state
    if (st === "succeeded") return { message: t("bo.ops.refundDone"), outcome: st, key: randomUUID() }
    // Pending: keep the key so a retry replays the same refund. Failed: terminal, a new submit needs a new key.
    if (st === "pending") return { message: t("bo.ops.refundPending"), outcome: st, values, key }
    return { error: t("bo.ops.refundFailed"), outcome: st, values, key: randomUUID() }
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 409 && e.code === "idempotency_conflict") {
        done(s(fd, "orderId"))
        return { error: t("bo.ops.refundConflict"), outcome: "conflict", values, key }
      }
      return fail(`${e.message}${e.code ? ` (${e.code})` : ""}`)
    }
    throw e
  }
}

export async function placeWithVendor(_: ActionResult, fd: FormData) {
  return run(async () => {
    const ref = s(fd, "vendorRef")
    const key = s(fd, "idempotencyKey") || randomUUID()
    await apiJson("POST", `/v1/fulfillment/deliveries/${enc(fd, "deliveryId")}/place`, { vendorId: s(fd, "vendorId"), ...(ref ? { vendorRef: ref } : {}), idempotencyKey: key }, { "idempotency-key": key })
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
