"use server"
import { revalidatePath } from "next/cache"
import { apiCall, apiJson } from "../../lib/session"
import { ApiError } from "../../lib/session"
import { run } from "../../lib/action"
import type { ActionResult } from "../../components/action-form"

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const done = (orderId: string) => revalidatePath(`/ops/orders/${orderId}`)

export async function claimDelivery(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/fulfillment/deliveries/${s(fd, "deliveryId")}/claim`)
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
export async function releaseDelivery(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/fulfillment/deliveries/${s(fd, "deliveryId")}/release`)
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
export async function advanceDelivery(_: ActionResult, fd: FormData) {
  return run(async () => {
    const note = s(fd, "note")
    await apiJson("POST", `/v1/fulfillment/deliveries/${s(fd, "deliveryId")}/advance`, { to: s(fd, "to"), ...(note ? { note } : {}) })
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
/** Upload the photo through the media endpoint, then attach it as proof of delivery. */
export async function attachPod(_: ActionResult, fd: FormData) {
  return run(async () => {
    const file = fd.get("photo")
    if (!(file instanceof File) || file.size === 0) throw new ApiError(400, "Photo required", "photo_required")
    const up = new FormData()
    up.set("file", file, file.name || "pod.jpg")
    up.set("alt", JSON.stringify({ en: `POD ${s(fd, "deliveryRef")}` }))
    const res = await apiCall("POST", "/v1/admin/media", up)
    if (!res.ok) {
      const p = (await res.json().catch(() => ({}))) as { detail?: string; code?: string }
      throw new ApiError(res.status, p.detail ?? "Upload failed", p.code)
    }
    const media = (await res.json()) as { id: string }
    const name = s(fd, "recipientName")
    await apiJson("POST", `/v1/fulfillment/deliveries/${s(fd, "deliveryId")}/pod`, { photoMediaId: media.id, ...(name ? { recipientName: name } : {}) })
    done(s(fd, "orderId"))
  })
}
export async function recordSubstitution(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/fulfillment/order-items/${s(fd, "itemId")}/substitution`, { substituteVariantId: s(fd, "variantId") })
    done(s(fd, "orderId"))
  })
}
export async function issueTracking(_: ActionResult, fd: FormData) {
  return run(async () => {
    const r = await apiJson<{ path: string }>("POST", `/v1/fulfillment/deliveries/${s(fd, "deliveryId")}/tracking-token`)
    return r.path
  })
}
export async function cancelOrder(_: ActionResult, fd: FormData) {
  return run(async () => {
    await apiJson("POST", `/v1/ops/orders/${s(fd, "orderId")}/cancel`, { reason: s(fd, "reason") })
    done(s(fd, "orderId"))
    revalidatePath("/ops")
  })
}
