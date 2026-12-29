"use client"

import { useRouter } from "next/navigation"
import { LANG_COOKIE, LOCALES, LOCALE_NAMES, type Locale } from "@snapremote/i18n"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@snapremote/ui"

const YEAR = 60 * 60 * 24 * 365

export function LangSwitch({ locale, label }: { locale: Locale; label: string }) {
  const router = useRouter()
  return (
    <Select
      value={locale}
      onValueChange={(v) => {
        // Share the choice with the landing host when under khonevadeh.com (drop a stale host-only copy first).
        const shared = /(^|\.)khonevadeh\.com$/.test(location.hostname)
        if (shared) document.cookie = `${LANG_COOKIE}=; path=/; max-age=0`
        document.cookie = `${LANG_COOKIE}=${v}; path=/; max-age=${YEAR}; samesite=lax${shared ? "; domain=.khonevadeh.com" : ""}`
        router.refresh()
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-auto" data-track="lang-switch">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {LOCALES.map((l) => (
          <SelectItem key={l} value={l}>
            {LOCALE_NAMES[l]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function CountryPicker({ countries, names, label, initial }: { countries: string[]; names: Record<string, string>; label: string; initial?: string }) {
  const router = useRouter()
  const first = countries[0]
  const value = initial && countries.includes(initial) ? initial : first
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        document.cookie = `sr-country=${v}; path=/; max-age=${YEAR}; samesite=lax`
        router.refresh()
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-auto" data-track="country-picker">
        <SelectValue>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {countries.map((c) => (
          <SelectItem key={c} value={c}>
            {c} · {names[c]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
