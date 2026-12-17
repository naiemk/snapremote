import { headers } from "next/headers"
import { DEFAULT_LOCALE, LANG_HEADER, createT, isLocale, type Locale } from "@snapremote/i18n"

export async function getLocale(): Promise<Locale> {
  const v = (await headers()).get(LANG_HEADER)
  return isLocale(v) ? v : DEFAULT_LOCALE
}

export async function getT() {
  const locale = await getLocale()
  return { locale, t: createT(locale) }
}
