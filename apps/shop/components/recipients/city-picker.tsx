"use client"

import { useMemo, useState } from "react"
import type { CityDto } from "@snapremote/schemas"
import type { Locale, TFunction } from "@snapremote/i18n"
import { field } from "../buy/styles"

/**
 * City chosen from the country's list: popular chips, then a type-to-filter list. Typing never sets the value;
 * only picking an item does (`onPick`).
 */
export function CityPicker({ cities, selected, onPick, locale, t }: { cities: CityDto[]; selected: string | null; onPick: (c: CityDto) => void; locale: Locale; t: TFunction }) {
  const [search, setSearch] = useState("")
  const [changing, setChanging] = useState(false)
  const nameOf = (c: CityDto) => c.name[locale] ?? c.name.en ?? c.value
  const popular = useMemo(() => cities.filter((c) => c.popular !== null).sort((a, b) => (a.popular ?? 0) - (b.popular ?? 0)), [cities])
  const q = search.trim().toLowerCase()
  const hits = useMemo(() => (q ? cities.filter((c) => nameOf(c).toLowerCase().includes(q) || c.value.toLowerCase().includes(q)).slice(0, 8) : []), [cities, q])
  const current = cities.find((c) => c.value === selected)
  const pick = (c: CityDto) => { setSearch(""); setChanging(false); onPick(c) }
  const showList = !current || changing
  // A single-city country (Iran: Tehran) needs no typing at all.
  const onlyOne = cities.length === 1

  return (
    <section className="space-y-2" data-testid="city-picker">
      {current && !changing && (
        <p className="flex items-center justify-between gap-2 text-sm">
          <span><span className="text-ink-600">{t("shop.addr.citySelected")}:</span> <strong data-testid="city-selected">{nameOf(current)}</strong></span>
          {!onlyOne && <button type="button" className="min-h-11 px-2 text-brand-700 underline" onClick={() => setChanging(true)}>{t("shop.addr.cityChange")}</button>}
        </p>
      )}
      {showList && popular.length > 0 && (
        <div className="space-y-2" aria-label={t("shop.addr.popular")}>
          <h2 className="text-sm font-medium">{t("shop.addr.popular")}</h2>
          <div className="flex flex-wrap gap-2">
            {popular.map((c) => (
              <button key={c.value} type="button" onClick={() => pick(c)} aria-pressed={selected === c.value} data-testid="city-chip" className={`min-h-11 rounded-full border px-4 text-sm ${selected === c.value ? "border-brand-600 bg-brand-50 font-semibold" : "border-line-200 bg-white"}`}>{nameOf(c)}</button>
            ))}
          </div>
        </div>
      )}
      {showList && cities.length > popular.length && (
        <div className="space-y-2">
          <label className="block text-sm font-medium">
            {t("shop.addr.search")}
            <input className={`${field} mt-1 font-normal`} type="search" value={search} placeholder={t("shop.addr.searchHint")} onChange={(e) => setSearch(e.target.value)} data-testid="city-search" role="combobox" aria-expanded={hits.length > 0} aria-controls="city-hits" autoComplete="off" />
          </label>
          {hits.length > 0 && (
            <ul id="city-hits" role="listbox" className="divide-y divide-line-200 rounded-xl border border-line-200 bg-white text-sm">
              {hits.map((c) => <li key={c.value} role="option" aria-selected={selected === c.value}><button type="button" className="min-h-11 w-full px-3 text-start" onClick={() => pick(c)} data-testid="city-option">{nameOf(c)}</button></li>)}
            </ul>
          )}
          {q && hits.length === 0 && <p className="text-sm text-ink-600" role="status">{t("shop.addr.noCity")}</p>}
        </div>
      )}
    </section>
  )
}
