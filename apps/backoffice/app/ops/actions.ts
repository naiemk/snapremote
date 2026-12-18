"use server"
import { revalidatePath } from "next/cache"
import { apiJson } from "../../lib/session"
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
