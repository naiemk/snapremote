import { NextResponse, type NextRequest } from "next/server"
import { LANG_COOKIE, LANG_HEADER, detectLocale, isLocale } from "@snapremote/i18n"

export function middleware(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("lang")
  const locale = detectLocale({ query: q, cookie: req.cookies.get(LANG_COOKIE)?.value, acceptLanguage: req.headers.get("accept-language") })
  const headers = new Headers(req.headers)
  headers.set(LANG_HEADER, locale)
  const res = NextResponse.next({ request: { headers } })
  if (isLocale(q)) res.cookies.set(LANG_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" })
  return res
}

export const config = { matcher: ["/((?!_next/|healthz|favicon.ico).*)"] }
