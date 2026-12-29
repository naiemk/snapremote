import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"
import { dir } from "@snapremote/i18n"
import { Toaster } from "@snapremote/ui"
import { Tracker } from "../components/tracker"
import { Shell } from "../components/shell"
import { getLocale } from "../lib/locale"
import "./globals.css"

export const metadata: Metadata = { title: "SnapRemote" }
export const viewport: Viewport = { width: "device-width", initialScale: 1 }

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale()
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
