import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"
import { dir } from "@snapremote/i18n"
import { Toaster } from "@snapremote/ui"
import { getLocale } from "../lib/locale"
import "./globals.css"

export const metadata: Metadata = { title: "SnapRemote back office", robots: { index: false } }
export const viewport: Viewport = { width: "device-width", initialScale: 1 }

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale()
  return (
    <html lang={locale} dir={dir(locale)}>
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  )
}
