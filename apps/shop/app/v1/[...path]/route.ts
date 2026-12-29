/**
 * Runtime proxy for `/v1/*` to the API. A next.config rewrite would bake API_URL in at build time
 * (the image would point at localhost), so this reads process.env.API_URL on every request.
 * Sets x-forwarded-for to exactly one IP (see lib/client-ip) so the API (TRUST_PROXY=1) sees the real client.
 */
import { clientIp, isDotSegment } from "../../../lib/client-ip"

export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ path: string[] }> }

async function proxy(req: Request, ctx: Ctx): Promise<Response> {
  const base = (process.env.API_URL ?? "").replace(/\/$/, "")
  if (!base) return Response.json({ title: "API not configured", status: 502 }, { status: 502 })
  const { path } = await ctx.params
  if (path.some(isDotSegment)) return Response.json({ title: "Bad path", status: 400 }, { status: 400 })
  const url = new URL(req.url)
  const target = `${base}/v1/${path.map(encodeURIComponent).join("/")}${url.search}`

  const headers = new Headers()
  for (const name of ["content-type", "cookie", "accept", "accept-language", "idempotency-key", "origin", "referer", "user-agent"]) {
    const v = req.headers.get(name)
    if (v) headers.set(name, v)
  }
  const ip = clientIp(req.headers)
  if (ip) headers.set("x-forwarded-for", ip)
  const hasBody = req.method !== "GET" && req.method !== "HEAD"
  let upstream: Response
  try {
    upstream = await fetch(target, { method: req.method, headers, body: hasBody ? await req.arrayBuffer() : undefined, redirect: "manual", cache: "no-store" })
  } catch {
    return Response.json({ title: "API unreachable", status: 502 }, { status: 502 })
  }

  const out = new Headers()
  const ct = upstream.headers.get("content-type")
  if (ct) out.set("content-type", ct)
  for (const name of ["retry-after", "location", "cache-control"]) {
    const v = upstream.headers.get(name)
    if (v) out.set(name, v)
  }
  for (const c of upstream.headers.getSetCookie()) out.append("set-cookie", c)
  return new Response(upstream.status === 204 || upstream.status === 304 ? null : upstream.body, { status: upstream.status, headers: out })
}

export const GET = proxy
export const POST = proxy
export const PUT = proxy
export const PATCH = proxy
export const DELETE = proxy
