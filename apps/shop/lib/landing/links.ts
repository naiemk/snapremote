import { headers } from "next/headers"
import { appUrl } from "../hosts"
import { LANDING_BASE_HEADER } from "../hosts"

/** Links from the landing into the shop always use the absolute APP_URL. */
export const shopHref = (path: string) => `${appUrl()}${path}`

/** Landing-internal links: "" on the root host, "/welcome" on the app/e2e host. */
export async function landingBase(): Promise<string> {
  return (await headers()).get(LANDING_BASE_HEADER) ?? ""
}
export type Links = { base: string; shop: (path: string) => string; here: (path: string) => string; home: string }
export async function getLinks(): Promise<Links> {
  const base = await landingBase()
  return { base, shop: shopHref, here: (p) => `${base}${p}` || "/", home: base || "/" }
}
