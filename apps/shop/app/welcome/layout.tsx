import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"
import { getT } from "../../lib/locale"
import "./landing.css"

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t("landing.meta.title"), description: t("landing.meta.desc") }
}
// No maximum-scale or user-scalable: pinch zoom stays available.
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#124b38" }

export default function WelcomeLayout({ children }: { children: ReactNode }) {
  return children
}
