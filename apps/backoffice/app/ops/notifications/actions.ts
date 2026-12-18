"use server"

import { revalidatePath } from "next/cache"
import { apiFetch } from "../../../lib/api"

export async function resend(formData: FormData) {
  const id = String(formData.get("id") ?? "")
  if (!/^[0-9a-f-]{36}$/i.test(id)) return
  await apiFetch(`/v1/ops/notifications/${encodeURIComponent(id)}/resend`, { method: "POST" })
  revalidatePath("/ops/notifications")
}
