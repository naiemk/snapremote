/**
 * Server-side API client for the ops screens. Staff sign-in UI is not built yet, so calls carry a
 * service token from BACKOFFICE_API_TOKEN (scopes: notifications:read, notifications:write).
 * Replace this one module when staff sessions land.
 */
export async function apiFetch<T>(path: string, init: { method?: "GET" | "POST" } = {}): Promise<T> {
  const base = (process.env.INTERNAL_API_URL ?? process.env.API_URL ?? "").replace(/\/$/, "")
  const token = process.env.BACKOFFICE_API_TOKEN
  if (!base || !token) throw new Error("API_URL and BACKOFFICE_API_TOKEN must be set")
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: init.method === "POST" ? "{}" : undefined,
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
