import { NextResponse, type NextRequest } from "next/server"
import { LANG_COOKIE, LANG_HEADER, detectLocale, isLocale } from "@snapremote/i18n"

/** Host `admin.*` serves /admin/*, `ops.*` serves /ops/*; anything else (localhost) serves both. */
function areaForHost(host: string | null): "admin" | "ops" | null {
  const h = (host ?? "").toLowerCase()
  if (h.startsWith("admin.")) return "admin"
  if (h.startsWith("ops.")) return "ops"
  return null
}

export function middleware(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("lang")
  const locale = detectLocale({ query: q, cookie: req.cookies.get(LANG_COOKIE)?.value, acceptLanguage: req.headers.get("accept-language") })
  const headers = new Headers(req.headers)
  headers.set(LANG_HEADER, locale)

  const area = areaForHost(req.headers.get("host"))
  const path = req.nextUrl.pathname
  const shared = path === "/sign-in" || path.startsWith("/sign-in/") || path === "/forbidden"
  const prefixed = path === `/${area}` || path.startsWith(`/${area}/`)
  // Cheap gate: no session cookie means sign-in. Real authorisation happens in the layouts via /v1/whoami.
  const hasSession = req.cookies.getAll().some((c) => c.name.includes("better-auth"))
  if (!shared && !hasSession && process.env.DEV_MODE !== "1") {
    const url = req.nextUrl.clone()
    url.pathname = "/sign-in"
    url.search = isLocale(q) ? `?lang=${q}` : ""
    const redirect = NextResponse.redirect(url)
    if (isLocale(q)) redirect.cookies.set(LANG_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" })
    return redirect
  }
  let res: NextResponse
  if (area && !shared && !prefixed) {
    const url = req.nextUrl.clone()
    url.pathname = `/${area}${path === "/" ? "" : path}`
    res = NextResponse.rewrite(url, { request: { headers } })
  } else {
    res = NextResponse.next({ request: { headers } })
  }
  if (isLocale(q)) res.cookies.set(LANG_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" })
  return res
}

export const config = { matcher: ["/((?!_next/|healthz|favicon.ico).*)"] }
