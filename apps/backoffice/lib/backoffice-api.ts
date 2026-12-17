import "server-only"

/**
 * Server-side API client for the back office. Staff sign-in UI does not exist yet, so the
 * page calls the API with a service token from BACKOFFICE_API_TOKEN (scopes areas:read,
 * areas:write, countries:write). This is the only module that reads the token.
 */
export function apiConfigured(): boolean {
  return Boolean(process.env.API_URL && process.env.BACKOFFICE_API_TOKEN)
}

export async function boFetch<T>(method: string, path: string, body?: unknown): Promise<T> {
  const base = (process.env.API_URL ?? "").replace(/\/$/, "")
  const res = await fetch(`${base}${path}`, {
    method,
    cache: "no-store",
    headers: { authorization: `Bearer ${process.env.BACKOFFICE_API_TOKEN ?? ""}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as { detail?: string; title?: string }
  if (!res.ok) throw new Error(data.detail ?? data.title ?? `API ${res.status}`)
  return data as T
}

export type BoArea = {
  id: string
  countryCode: string
  slug: string
  name: Record<string, string>
  active: boolean
  timezone: string
  deliveryDays: { weekday: number; cutoffTime: string; leadDays: number; active: boolean }[]
  deliveryWindows: { label: string; startsAt: string; endsAt: string; active: boolean }[]
}
export type BoCountry = { code: string; enabled: boolean }
