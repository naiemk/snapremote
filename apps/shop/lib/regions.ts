import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import { cookies, headers } from "next/headers"
import { Reader, type CountryResponse } from "mmdb-lib"
import type { Locale } from "@snapremote/i18n"
import { clientIp } from "./client-ip"

/** Buyer regions. There is one catalog; the region only picks defaults (and optional per-region product hiding in the API). */
export const REGIONS = ["NA", "EU", "AE", "TR", "SE"] as const
export type Region = (typeof REGIONS)[number]
export const REGION_COOKIE = "sr-region"

export const isRegion = (v: unknown): v is Region => typeof v === "string" && (REGIONS as readonly string[]).includes(v)

const NA = new Set(["US", "CA", "MX"])
/** EU, EEA, UK, Switzerland (Sweden is its own region). */
const EU = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES",
  "IS", "LI", "NO", "GB", "CH",
])

const LOCALE_REGION: Record<Locale, Region> = { en: "NA", sv: "SE", tr: "TR", fa: "NA" }

/** Region for a locale alone (the fallback when the IP gives nothing). */
export const regionForLocale = (locale: Locale): Region => LOCALE_REGION[locale] ?? "NA"

/** ISO country to region; unknown or missing countries fall back by locale. */
export function countryToRegion(country: string | null | undefined, locale: Locale): Region {
  const c = (country ?? "").toUpperCase()
  if (c === "SE") return "SE"
  if (c === "AE") return "AE"
  if (c === "TR") return "TR"
  if (NA.has(c)) return "NA"
  if (EU.has(c)) return "EU"
  return regionForLocale(locale)
}

let reader: Reader<CountryResponse> | null | undefined
/** The bundled DB-IP country lite database (CC-BY 4.0, db-ip.com); null when missing or unreadable. */
function loadReader(): Reader<CountryResponse> | null {
  if (reader !== undefined) return reader
  try {
    const rel = path.join("data", "dbip-country-lite.mmdb.gz")
    const file = [path.join(process.cwd(), rel), path.join(process.cwd(), "apps", "shop", rel)].find((p) => existsSync(p))
    reader = file ? new Reader<CountryResponse>(gunzipSync(readFileSync(file))) : null
  } catch {
    reader = null
  }
  return reader
}

/** ISO country for an IP, or null. Never throws. */
export function countryFromIp(ip: string | null): string | null {
  if (!ip) return null
  try {
    return loadReader()?.get(ip)?.country?.iso_code ?? null
  } catch {
    return null
  }
}

/** Region from the picker cookie, else from the client IP, else from the locale. Never throws. */
export async function getRegion(locale: Locale): Promise<Region> {
  try {
    const v = (await cookies()).get(REGION_COOKIE)?.value
    if (isRegion(v)) return v
    return countryToRegion(countryFromIp(clientIp(await headers())), locale)
  } catch {
    return regionForLocale(locale)
  }
}
