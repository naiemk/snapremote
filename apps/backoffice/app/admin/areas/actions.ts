"use server"

import { revalidatePath } from "next/cache"
import { boFetch, type BoArea } from "../../../lib/backoffice-api"

export async function setAreaActive(id: string, active: boolean) {
  await boFetch("PATCH", `/v1/admin/service-areas/${id}`, { active })
  revalidatePath("/admin/areas")
}

/** Sets the same cutoff on every delivery day of the area. */
export async function setAreaCutoff(id: string, cutoff: string) {
  if (!/^\d{2}:\d{2}$/.test(cutoff)) throw new Error("Cutoff must be HH:MM")
  const { areas } = await boFetch<{ areas: BoArea[] }>("GET", "/v1/admin/service-areas")
  const area = areas.find((a) => a.id === id)
  if (!area) throw new Error("Area not found")
  await boFetch("PUT", `/v1/admin/service-areas/${id}/delivery-days`, { days: area.deliveryDays.map((d) => ({ ...d, cutoffTime: cutoff })) })
  revalidatePath("/admin/areas")
}
