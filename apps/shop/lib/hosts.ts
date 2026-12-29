/**
 * Host split. The root host (LANDING_HOST, default khonevadeh.com) serves the marketing landing at `/`;
 * the shop lives on APP_URL (default https://app.khonevadeh.com). All values are read at request time.
 * Edge-safe: no node imports.
 */
export const DEFAULT_LANDING_HOST = "khonevadeh.com"
export const DEFAULT_APP_URL = "https://app.khonevadeh.com"

export const landingHost = () => (process.env.LANDING_HOST || DEFAULT_LANDING_HOST).trim().toLowerCase()
export const appUrl = () => (process.env.APP_URL || DEFAULT_APP_URL).trim().replace(/\/+$/, "")
export const contactEmail = () => (process.env.CONTACT_EMAIL || "support@khonevadeh.com").trim()
/** Digits only (wa.me form), or "" when WHATSAPP_NUMBER is unset. */
export const whatsappDigits = () => (process.env.WHATSAPP_NUMBER ?? "").replace(/\D/g, "")

/** True when the Host header is the root (landing) host, with or without www and port. */
export function isRootHost(hostHeader: string | null | undefined): boolean {
  const host = (hostHeader ?? "").split(":")[0]!.trim().toLowerCase()
  const root = landingHost().split(":")[0]!
  return host === root || host === `www.${root}`
}

/** Landing paths served on the root host, mapped to the internal /welcome routes. */
export const LANDING_ROUTES: Record<string, string> = {
  "/": "/welcome",
  "/request": "/welcome/request",
  "/contact": "/welcome/contact",
  "/contact/whatsapp": "/welcome/contact/whatsapp",
}

/** Paths that stay served on the root host untouched (API proxy, build assets, health, static files). */
export function isPassthrough(pathname: string): boolean {
  return (
    pathname === "/healthz" ||
    pathname.startsWith("/v1/") ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/landing/") ||
    /\.[a-z0-9]{2,5}$/i.test(pathname)
  )
}

/** Set by middleware: request is rendered with the landing chrome (no shop shell). */
export const LANDING_HEADER = "x-sr-landing"
/** Set by middleware: prefix landing links need, "" on the root host and "/welcome" on the app host. */
export const LANDING_BASE_HEADER = "x-sr-lbase"

/**
 * Cookie domain for the language cookie so it is shared between the landing and the app host:
 * ".<LANDING_HOST>" when the request host is that host (or a subdomain of it), else undefined (host-only).
 */
export function langCookieDomain(hostHeader: string | null | undefined): string | undefined {
  const host = (hostHeader ?? "").split(":")[0]!.trim().toLowerCase()
  const root = landingHost().split(":")[0]!
  if (!root.includes(".") || /^\d+(\.\d+){3}$/.test(root)) return undefined
  return host === root || host.endsWith(`.${root}`) ? `.${root}` : undefined
}
