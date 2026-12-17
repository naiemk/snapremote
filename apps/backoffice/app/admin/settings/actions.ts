"use server"

import { revalidatePath } from "next/cache"
import { boFetch } from "../../../lib/backoffice-api"

export async function setCountryEnabled(code: string, enabled: boolean, reason: string) {
  if (reason.trim().length < 3) throw new Error("A reason is required")
  await boFetch("PATCH", `/v1/admin/countries/${code}`, { enabled, reason: reason.trim() })
  revalidatePath("/admin/settings")
}
