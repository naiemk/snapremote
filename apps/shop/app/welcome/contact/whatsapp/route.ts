import { NextResponse, type NextRequest } from "next/server"
import { createT, isLocale, DEFAULT_LOCALE, LANG_HEADER } from "@snapremote/i18n"
import { whatsappDigits } from "../../../../lib/hosts"

export const dynamic = "force-dynamic"

/**
 * 302 to wa.me with a prefilled message in the visitor's language. Middleware routes here only when
 * WHATSAPP_NUMBER is set; otherwise it serves the "coming soon" page at /welcome/contact/soon.
 */
export async function GET(req: NextRequest) {
  const digits = whatsappDigits()
  if (!digits) return new Response(null, { status: 404 })
  const h = req.headers.get(LANG_HEADER)
  const text = createT(isLocale(h) ? h : DEFAULT_LOCALE)("landing.wa.prefill")
  return NextResponse.redirect(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`, 302)
}
