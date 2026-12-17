export const COUNTRY_CODES = ["US", "CA", "SE", "AE", "TR", "IR"] as const
export type CountryCode = (typeof COUNTRY_CODES)[number]
export const COUNTRY_COOKIE = "sr-country"

type ApiCountry = { code?: string; iso2?: string; enabled?: boolean }

/**
 * Enabled countries from API_URL/v1/countries. Fails closed: when the API is not
 * configured, unreachable or errors, no country is offered (a kill switch must never fail open).
 */
export async function getEnabledCountries(): Promise<CountryCode[]> {
  const base = process.env.INTERNAL_API_URL ?? process.env.API_URL
  if (!base) return []
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/v1/countries`, { cache: "no-store", signal: AbortSignal.timeout(1500) })
    if (!res.ok) return []
    const body = (await res.json()) as ApiCountry[] | { countries?: ApiCountry[]; items?: ApiCountry[] }
    const list = Array.isArray(body) ? body : (body.countries ?? body.items ?? [])
    const enabled = new Set(list.filter((c) => c.enabled !== false).map((c) => (c.code ?? c.iso2 ?? "").toUpperCase()))
    return COUNTRY_CODES.filter((c) => enabled.has(c))
  } catch {
    return []
  }
}
