/**
 * Runtime proxy for `/v1/*` to the API. A next.config rewrite would bake API_URL in at build time
 * (the image would point at localhost), so this reads process.env.API_URL on every request.
 * No X-Forwarded-For is added: the API sees the shop server as the client.
 */
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ path: string[] }> }

async function proxy(req: Request, ctx: Ctx): Promise<Response> {
  const base = (process.env.API_URL ?? "").replace(/\/$/, "")
  if (!base) return Response.json({ title: "API not configured", status: 502 }, { status: 502 })
  const { path } = await ctx.params
  const url = new URL(req.url)
  const target = `${base}/v1/${path.map(encodeURIComponent).join("/")}${url.search}`

  const headers = new Headers()
  for (const name of ["content-type", "cookie", "accept", "accept-language", "idempotency-key"]) {
    const v = req.headers.get(name)
    if (v) headers.set(name, v)
  }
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
  for (const c of upstream.headers.getSetCookie()) out.append("set-cookie", c)
  return new Response(upstream.status === 204 || upstream.status === 304 ? null : upstream.body, { status: upstream.status, headers: out })
}

export const GET = proxy
export const POST = proxy
export const PUT = proxy
export const PATCH = proxy
export const DELETE = proxy
