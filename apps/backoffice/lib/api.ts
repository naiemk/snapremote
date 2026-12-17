import "server-only"

/**
 * Server-side API client for the back office. Staff sign-in UI is not built yet, so calls carry a
 * service token from BACKOFFICE_API_TOKEN (scopes: notifications:*, areas:read, countries:read).
 * This is the only module that reads the token. Replace it when staff sessions land.
 * Do not expose mutations of money/availability through server actions while the token is shared.
 */
export function apiConfigured(): boolean {
  return Boolean((process.env.INTERNAL_API_URL ?? process.env.API_URL) && process.env.BACKOFFICE_API_TOKEN)
}

export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const base = (process.env.INTERNAL_API_URL ?? process.env.API_URL ?? "").replace(/\/$/, "")
  const token = process.env.BACKOFFICE_API_TOKEN
  if (!base || !token) throw new Error("API_URL and BACKOFFICE_API_TOKEN must be set")
  const method = init.method ?? "GET"
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: init.body !== undefined ? JSON.stringify(init.body) : method === "POST" ? "{}" : undefined,
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`API ${res.status} ${path}`)
  return (await res.json()) as T
}

export interface OutboxItem {
  id: string
  template: string
  toAddress: string
  locale: string
  status: "pending" | "sent" | "failed"
  attempts: number
  lastError: string | null
  createdAt: string
}
export interface Preview {
  subject: string
  html: string
  text: string
  dir: "ltr" | "rtl"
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
