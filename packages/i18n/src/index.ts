import en from "./messages/en.json"
import sv from "./messages/sv.json"
import fa from "./messages/fa.json"
import tr from "./messages/tr.json"

export const LOCALES = ["en", "sv", "fa", "tr"] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = "en"
export const LANG_COOKIE = "sr-lang"
export const LANG_HEADER = "x-sr-lang"

export type MessageKey = keyof typeof en
const catalogs: Record<Locale, Record<MessageKey, string>> = { en, sv, fa, tr }

export const LOCALE_NAMES: Record<Locale, string> = { en: "English", sv: "Svenska", fa: "فارسی", tr: "Türkçe" }

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v)
}

export function dir(locale: Locale): "rtl" | "ltr" {
  return locale === "fa" ? "rtl" : "ltr"
}

/** Resolve locale: ?lang, then cookie, then Accept-Language, then default. */
export function detectLocale(input: { query?: string | null; cookie?: string | null; acceptLanguage?: string | null }): Locale {
  if (isLocale(input.query)) return input.query
  if (isLocale(input.cookie)) return input.cookie
  if (input.acceptLanguage) {
    const ranked = input.acceptLanguage
      .split(",")
      .map((part, i) => {
        const [tag = "", ...params] = part.trim().split(";")
        const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="))
        return { base: tag.trim().toLowerCase().split("-")[0] ?? "", q: q ? Number(q.slice(2)) : 1, i }
      })
      .filter((x) => x.q > 0)
      .sort((a, b) => b.q - a.q || a.i - b.i)
    for (const { base } of ranked) if (isLocale(base)) return base
  }
  return DEFAULT_LOCALE
}

export type TFunction = (key: MessageKey, params?: Record<string, string | number>) => string

export function createT(locale: Locale): TFunction {
  const cat = catalogs[locale]
  return (key, params) => {
    const raw = cat[key] ?? en[key]
    if (!params) return raw
    return raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? localizeDigits(String(params[k]), locale) : m))
  }
}

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹"

/** Latin digits to Persian digits when locale is fa; other locales unchanged. */
export function localizeDigits(s: string, locale: Locale): string {
  return locale === "fa" ? s.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d) : s
}

/** Map Persian/Arabic-Indic digits back to Latin (for parsing input). */
export function normalizeDigits(s: string): string {
  return s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
}

export function formatNumber(n: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === "fa" ? "fa-IR" : locale).format(n)
}

export const catalogKeys = (): string[] => Object.keys(en)
