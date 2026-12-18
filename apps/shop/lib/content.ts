import type { Locale } from "@snapremote/i18n"
import type { PublicContentPage, PublicContentSummary } from "@snapremote/schemas"
import { get } from "./catalog"

/** Content module client for the shop. Server components only. Both calls return empty/null when nothing is live. */
export async function listContent(country: string | null, locale: Locale, kind?: "occasion" | "page"): Promise<PublicContentSummary[]> {
  if (!country) return []
  return (await get<{ pages: PublicContentSummary[] }>("/v1/content/pages", { country, locale, kind }))?.pages ?? []
}

export async function getContent(country: string | null, locale: Locale, kind: "occasion" | "page", slug: string): Promise<PublicContentPage | null> {
  if (!country) return null
  return get<PublicContentPage>(`/v1/content/pages/${kind}/${encodeURIComponent(slug)}`, { country, locale })
}
