import "server-only"
import { revalidatePath } from "next/cache"
import { NextResponse } from "next/server"
import { ApiError, apiCall, apiJson, devToken, hasSessionCookie } from "./session"

const MAX = 12 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const fail = (status: number, error: string) => NextResponse.json({ error }, { status })

async function uploadMedia(file: File, extra: Record<string, string>): Promise<{ id: string }> {
  const up = new FormData()
  up.set("file", file, file.name || "upload.jpg")
  for (const [k, v] of Object.entries(extra)) up.set(k, v)
  const res = await apiCall("POST", "/v1/admin/media", up)
  if (!res.ok) {
    const p = (await res.json().catch(() => ({}))) as { detail?: string; code?: string }
    throw new ApiError(res.status, p.detail ?? "Upload failed", p.code)
  }
  return (await res.json()) as { id: string }
}

/** Upload endpoint for files: the session is checked and the size capped before the body is read. */
export async function handleUpload(req: Request, kind: "pod" | "image" | "dispute" | "receipt"): Promise<Response> {
  if (!(await hasSessionCookie()) && !devToken()) return fail(401, "Sign in required")
  const len = Number(req.headers.get("content-length") ?? "0")
  if (!len || len > MAX + 64 * 1024) return fail(413, "File too large (max 12 MB)")
  try {
    const fd = await req.formData()
    const file = fd.get("photo")
    if (!(file instanceof File) || file.size === 0) return fail(400, "File required")
    if (file.size > MAX) return fail(413, "File too large (max 12 MB)")
    if (kind === "pod") {
      const deliveryId = text(fd, "deliveryId")
      if (!UUID.test(deliveryId)) return fail(400, "Bad delivery id")
      const media = await uploadMedia(file, { alt: JSON.stringify({ en: `POD ${text(fd, "deliveryRef")}` }) })
      const name = text(fd, "recipientName")
      await apiJson("POST", `/v1/fulfillment/deliveries/${deliveryId}/pod`, { photoMediaId: media.id, ...(name ? { recipientName: name } : {}) })
      revalidatePath(`/ops/orders/${text(fd, "orderId")}`)
    } else if (kind === "receipt") {
      const deliveryId = text(fd, "deliveryId")
      if (!UUID.test(deliveryId)) return fail(400, "Bad delivery id")
      const lines = text(fd, "lines").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
        const [description = "", qty = "1", cost = "0"] = l.split("|").map((x) => x.trim())
        return { description, qty: Number(qty), costIrrMinor: Number(cost.replace(/[,\s]/g, "")) }
      })
      if (lines.length === 0 || lines.some((l) => !l.description || !Number.isInteger(l.qty) || l.qty < 1 || !Number.isInteger(l.costIrrMinor) || l.costIrrMinor < 0)) return fail(400, "Bad receipt lines")
      const fee = Number(text(fd, "vendorFeeIrrMinor") || "0")
      const fx = Number(text(fd, "fxIrrPerMajor"))
      if (!Number.isInteger(fee) || fee < 0 || !Number.isInteger(fx) || fx < 1) return fail(400, "Bad amounts")
      const media = await uploadMedia(file, { alt: JSON.stringify({ en: `Receipt ${text(fd, "deliveryRef")}` }) })
      const key = text(fd, "idempotencyKey") || crypto.randomUUID()
      await apiJson("POST", `/v1/fulfillment/deliveries/${deliveryId}/receipt`, { mediaId: media.id, lines, vendorFeeIrrMinor: fee, fxIrrPerMajor: fx, idempotencyKey: key }, { "idempotency-key": key })
      revalidatePath(`/ops/orders/${text(fd, "orderId")}`)
    } else if (kind === "dispute") {
      const id = text(fd, "id")
      if (!UUID.test(id)) return fail(400, "Bad dispute id")
      const evKind = text(fd, "kind")
      const media = await uploadMedia(file, { alt: JSON.stringify({ en: `Dispute evidence ${id}` }) })
      const note = text(fd, "note")
      const key = text(fd, "idempotencyKey") || crypto.randomUUID()
      await apiJson("POST", `/v1/disputes/${id}/evidence`, { kind: evKind, mediaId: media.id, ...(note ? { note } : {}), idempotencyKey: key }, { "idempotency-key": key })
      revalidatePath(`/admin/disputes/${id}`)
    } else {
      const id = text(fd, "id")
      if (!UUID.test(id)) return fail(400, "Bad product id")
      const alt = text(fd, "alt")
      await uploadMedia(file, { productId: id, alt: JSON.stringify(alt ? { en: alt, sv: alt, fa: alt, tr: alt } : {}) })
      revalidatePath(`/admin/catalog/${id}`)
    }
    return NextResponse.json({ message: "OK" })
  } catch (e) {
    if (e instanceof ApiError) return fail(e.status, `${e.message}${e.code ? ` (${e.code})` : ""}`)
    throw e
  }
}
