import { headers } from "next/headers"
import { isLocale, type Locale } from "@snapremote/i18n"
import { appUrl, LANDING_BASE_HEADER } from "../hosts"
import { getLocale } from "../locale"

/** Links from the landing into the shop use the absolute APP_URL and carry the chosen language (?lang=). */
export const shopHref = (path: string, lang?: Locale) => {
  if (!isLocale(lang)) return `${appUrl()}${path}`
  const [beforeHash = "", hash] = path.split("#")
  const sep = beforeHash.includes("?") ? "&" : "?"
  return `${appUrl()}${beforeHash}${sep}lang=${lang}${hash !== undefined ? `#${hash}` : ""}`
}

/** Landing-internal links: "" on the root host, "/welcome" on the app/e2e host. */
export async function landingBase(): Promise<string> {
  return (await headers()).get(LANDING_BASE_HEADER) ?? ""
}
export type Links = { base: string; locale: Locale; shop: (path: string) => string; here: (path: string) => string; home: string }
export async function getLinks(): Promise<Links> {
  const base = await landingBase()
  const locale = await getLocale()
  return { base, locale, shop: (p) => shopHref(p, locale), here: (p) => `${base}${p}` || "/", home: base || "/" }
}
