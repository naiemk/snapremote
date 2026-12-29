import { NextResponse, type NextRequest } from "next/server"
import { LANG_COOKIE, LANG_HEADER, detectLocale, isLocale } from "@snapremote/i18n"
import { LANDING_BASE_HEADER, LANDING_HEADER, LANDING_ROUTES, appUrl, langCookieDomain, isPassthrough, isRootHost, whatsappDigits } from "./lib/hosts"

export function middleware(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("lang")
  const locale = detectLocale({ query: q, cookie: req.cookies.get(LANG_COOKIE)?.value, acceptLanguage: req.headers.get("accept-language") })
  const headers = new Headers(req.headers)
  headers.set(LANG_HEADER, locale)
  headers.delete(LANDING_HEADER)
  headers.delete(LANDING_BASE_HEADER)

  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host")
  const setLang = (res: NextResponse) => {
    if (isLocale(q)) res.cookies.set(LANG_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", domain: langCookieDomain(host) })
    return res
  }

  const pathname = req.nextUrl.pathname.length > 1 ? req.nextUrl.pathname.replace(/\/+$/, "") : req.nextUrl.pathname

  if (isRootHost(host) && !isPassthrough(pathname)) {
    let target = LANDING_ROUTES[pathname]
    if (target === "/welcome/contact/whatsapp" && !whatsappDigits()) target = "/welcome/contact/soon"
    if (target) {
      headers.set(LANDING_HEADER, "1")
      headers.set(LANDING_BASE_HEADER, "")
      const url = req.nextUrl.clone()
      url.pathname = target
      return setLang(NextResponse.rewrite(url, { request: { headers } }))
    }
    // Everything else belongs to the shop host: permanent redirect keeping path and query.
    return NextResponse.redirect(new URL(`${pathname}${req.nextUrl.search}`, appUrl()), 308)
  }

  if (pathname === "/welcome" || pathname.startsWith("/welcome/")) {
    headers.set(LANDING_HEADER, "1")
    headers.set(LANDING_BASE_HEADER, "/welcome")
    if (pathname === "/welcome/contact/whatsapp" && !whatsappDigits()) {
      const url = req.nextUrl.clone()
      url.pathname = "/welcome/contact/soon"
      return setLang(NextResponse.rewrite(url, { request: { headers } }))
    }
  }
  return setLang(NextResponse.next({ request: { headers } }))
}

export const config = { matcher: ["/((?!_next/|healthz|favicon.ico).*)"] }
