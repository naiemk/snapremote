import "server-only"
import { cookies, headers } from "next/headers"

/**
 * Backoffice-to-API transport. The backoffice is a BFF: the browser holds Better Auth cookies
 * (host-only, so admin.* and ops.* are separate sessions) and every API call forwards them, so the
 * API sees the signed-in staff user. The shared BACKOFFICE_API_TOKEN is a dev fallback, DEV_MODE=1 only.
 */
export const apiBase = () => (process.env.INTERNAL_API_URL ?? process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "")
export const devToken = () => (process.env.DEV_MODE === "1" ? process.env.BACKOFFICE_API_TOKEN || null : null)
const isAuthCookie = (name: string) => name.includes("better-auth")

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message)
  }
}

export async function hasSessionCookie(): Promise<boolean> {
  return (await cookies()).getAll().some((c) => isAuthCookie(c.name))
}

/** Relay Set-Cookie from the API to the browser: host-only, original flags kept. */
async function relayCookies(res: Response) {
  const raw = res.headers.getSetCookie?.() ?? []
  if (!raw.length) return
  const jar = await cookies()
  for (const line of raw) {
    const [pair = "", ...attrs] = line.split(";").map((s) => s.trim())
    const eq = pair.indexOf("=")
    if (eq < 1) continue
    const name = pair.slice(0, eq)
    let value = pair.slice(eq + 1)
    try {
      value = decodeURIComponent(value)
    } catch {
      /* keep raw value */
    }
    const opt: Record<string, unknown> = { path: "/" }
    for (const a of attrs) {
      const [k = "", v = ""] = a.split("=")
      const key = k.toLowerCase()
      if (key === "httponly") opt.httpOnly = true
      else if (key === "secure") opt.secure = true
      else if (key === "samesite") opt.sameSite = (v || "lax").toLowerCase()
      else if (key === "max-age") opt.maxAge = Number(v)
      else if (key === "expires" && opt.maxAge === undefined) opt.expires = new Date(v)
      else if (key === "path") opt.path = v
    }
    try {
      jar.set(name, value, opt)
    } catch {
      // Server Components cannot set cookies; only actions and handlers can. Sign-in runs in an action.
    }
  }
}

export async function apiCall(method: string, path: string, body?: unknown, extraHeaders?: { "idempotency-key"?: string }): Promise<Response> {
  const h = await headers()
  const jar = await cookies()
  const out: Record<string, string> = {}
  if (extraHeaders?.["idempotency-key"]) out["idempotency-key"] = extraHeaders["idempotency-key"]
  const mine = jar.getAll().filter((c) => isAuthCookie(c.name))
  if (mine.length) {
    out.cookie = mine.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ")
  } else {
    const token = devToken()
    if (token) out.authorization = `Bearer ${token}`
  }
  const host = h.get("x-forwarded-host") ?? h.get("host")
  if (host) out.origin = `${h.get("x-forwarded-proto") ?? (process.env.NODE_ENV === "production" ? "https" : "http")}://${host}`
  const xff = h.get("x-forwarded-for")
  if (xff) out["x-forwarded-for"] = xff
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body !== undefined) {
    out["content-type"] = "application/json"
    payload = JSON.stringify(body)
  } else if (method !== "GET" && method !== "HEAD") {
    out["content-type"] = "application/json"
    payload = "{}"
  }
  const res = await fetch(`${apiBase()}${path}`, { method, headers: out, body: payload, cache: "no-store" })
  await relayCookies(res)
  return res
}

export async function apiJson<T>(method: string, path: string, body?: unknown, extraHeaders?: { "idempotency-key"?: string }): Promise<T> {
  const res = await apiCall(method, path, body, extraHeaders)
  if (!res.ok) {
    const p = (await res.json().catch(() => ({}))) as { title?: string; detail?: string; code?: string; error?: string }
    throw new ApiError(res.status, p.detail ?? p.title ?? `API error ${res.status}`, p.code ?? p.error)
  }
  return (await res.json()) as T
}
