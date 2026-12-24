import { headers } from "next/headers"
import { DEFAULT_LOCALE, LANG_HEADER, createT, formatDateTime, isLocale, type Locale } from "@snapremote/i18n"

export async function getLocale(): Promise<Locale> {
  const v = (await headers()).get(LANG_HEADER)
  return isLocale(v) ? v : DEFAULT_LOCALE
}

export type When = (iso: string | null | undefined) => string

/** Date-time formatter bound to a locale: Jalali for fa, `YYYY-MM-DD HH:mm` (UTC) otherwise. */
export const whenFor = (locale: Locale): When => (iso) => (iso ? formatDateTime(iso, locale) : "-")

export async function getT() {
  const locale = await getLocale()
  return { locale, t: createT(locale), when: whenFor(locale) }
}
