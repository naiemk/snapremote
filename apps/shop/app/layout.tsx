import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"
import { headers } from "next/headers"
import { dir } from "@snapremote/i18n"
import { Toaster } from "@snapremote/ui"
import { Tracker } from "../components/tracker"
import { Shell } from "../components/shell"
import { LANDING_HEADER } from "../lib/hosts"
import { getLocale } from "../lib/locale"
import "./globals.css"

export const metadata: Metadata = { title: { default: "Khonevadeh", template: "%s | Khonevadeh" }, applicationName: "Khonevadeh" }
export const viewport: Viewport = { width: "device-width", initialScale: 1 }

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale()
  // Landing pages bring their own header/footer: no shop shell, no toaster.
  if ((await headers()).get(LANDING_HEADER) === "1") {
    return (
      <html lang={locale} dir={dir(locale)}>
        <body>{children}</body>
      </html>
    )
  }
  return (
    <html lang={locale} dir={dir(locale)}>
      <body>
        <Shell>{children}</Shell>
        <Toaster />
        <Tracker />
      </body>
    </html>
  )
}
