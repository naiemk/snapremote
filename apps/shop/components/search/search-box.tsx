"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Search } from "lucide-react"
import { createT, type Locale } from "@snapremote/i18n"
import { api } from "../../lib/api"
import { useStore } from "../../lib/cart-store"
import { field } from "../buy/styles"

const RECENT_KEY = "sr-recent-searches"
const readRecent = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 6) : []
  } catch {
    return []
  }
}
const saveRecent = (q: string) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([q, ...readRecent().filter((x) => x !== q)].slice(0, 6)))
  } catch {
    /* private mode: recents are optional */
  }
}

type Hit = { slug: string; name: string }

/** Search field with instant suggestions; recent and popular searches show while it is empty. */
export function SearchBox({ locale, country, initial }: { locale: Locale; country: string | null; initial: string }) {
  const t = createT(locale)
  const router = useRouter()
  const [q, setQ] = useState(initial)
  const region = useStore((s) => s.region)
  const [open, setOpen] = useState(false)
  const [hits, setHits] = useState<Hit[]>([])
  const [recent, setRecent] = useState<string[]>([])
  const [popular, setPopular] = useState<string[]>([])
  const seq = useRef(0)

  useEffect(() => {
    setRecent(readRecent())
    if (country) api.popularSearches(country).then((r) => setPopular(r.queries)).catch(() => undefined)
  }, [country])

  useEffect(() => {
    const term = q.trim()
    if (!country || !term || term === initial) return setHits([])
    const mine = ++seq.current
    const timer = setTimeout(() => {
      api
        .searchProducts(term, country, locale, 5, region ?? undefined)
        .then((r) => mine === seq.current && setHits(r.products.map((p) => ({ slug: p.slug, name: p.name }))))
        .catch(() => mine === seq.current && setHits([]))
    }, 200)
    return () => clearTimeout(timer)
  }, [q, country, locale, initial, region])

  const go = (term: string) => {
    const v = term.trim()
    if (!v) return
    saveRecent(v)
    setOpen(false)
    router.push(`/search?q=${encodeURIComponent(v)}`)
  }
  const chip = "rounded-full border border-line-200 bg-white px-3 py-1 text-sm"

  return (
    <div className="space-y-3">
      <form
        role="search"
        action="/search"
        onSubmit={(e) => {
          e.preventDefault()
          go(q)
        }}
        className="flex gap-2"
      >
        <input
          name="q"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setOpen(true)}
          placeholder={t("search.placeholder")}
          aria-label={t("search.label")}
          autoComplete="off"
          enterKeyHint="search"
          className={field}
        />
        <button type="submit" aria-label={t("search.submit")} className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white">
          <Search className="size-4" />
          <span className="hidden sm:inline">{t("search.submit")}</span>
        </button>
      </form>
      {open && q.trim() !== "" && hits.length > 0 && (
        <ul aria-label={t("search.suggestions")} className="divide-y divide-line-200 rounded-xl border border-line-200 bg-white text-sm">
          {hits.map((h) => (
            <li key={h.slug}>
              <Link href={`/p/${h.slug}`} className="block px-3 py-2.5">
                {h.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {open && q.trim() === "" && (recent.length > 0 || popular.length > 0) && (
        <div className="space-y-3 rounded-xl border border-line-200 bg-white p-3">
          {recent.length > 0 && (
            <section className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-ink-600">
                <h2>{t("search.recent")}</h2>
                <button
                  type="button"
                  onClick={() => {
                    localStorage.removeItem(RECENT_KEY)
                    setRecent([])
                  }}
                >
                  {t("search.clearRecent")}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recent.map((r) => (
                  <button key={r} type="button" className={chip} onClick={() => go(r)}>
                    {r}
                  </button>
                ))}
              </div>
            </section>
          )}
          {popular.length > 0 && (
            <section className="space-y-1.5">
              <h2 className="text-xs text-ink-600">{t("search.popular")}</h2>
              <div className="flex flex-wrap gap-2">
                {popular.map((r) => (
                  <button key={r} type="button" className={chip} onClick={() => go(r)}>
                    {r}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
