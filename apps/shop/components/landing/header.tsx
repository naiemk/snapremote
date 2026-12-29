"use client"
import { useEffect, useRef, useState } from "react"
import { LogoMark } from "@snapremote/ui"

export type NavItem = { href: string; label: string; track: string }
type Props = {
  brand: string
  tag: string
  homeHref: string
  homeLabel: string
  items: NavItem[]
  login: NavItem
  start: NavItem
  menuOpen: string
  menuClose: string
  navLabel: string
  langs: LangItem[]
  langLabel: string
}

export type LangItem = { code: string; name: string; current: boolean }

/** Same page, other language: keeps the landing path, other query params and the hash; never leaves the landing. */
function switchHref(code: string): string {
  if (typeof window === "undefined") return `?lang=${code}`
  const u = new URL(window.location.href)
  u.searchParams.set("lang", code)
  return `${u.pathname}${u.search}${u.hash}`
}

export function LangMenu({ langs, label, variant, onPick }: { langs: LangItem[]; label: string; variant: "menu" | "inline"; onPick?: () => void }) {
  const cur = langs.find((l) => l.current) ?? langs[0]!
  const links = (
    <ul className="lp-lang-list">
      {langs.map((l) => (
        <li key={l.code}>
          <a
            href={`?lang=${l.code}`}
            lang={l.code}
            hrefLang={l.code}
            data-track={`lp-lang-${l.code}`}
            aria-current={l.current ? "true" : undefined}
            onClick={(e) => {
              e.preventDefault()
              onPick?.()
              window.location.assign(switchHref(l.code))
            }}
          >
            {l.name}
          </a>
        </li>
      ))}
    </ul>
  )
  if (variant === "inline")
    return (
      <nav className="lp-langs-m" aria-label={label}>
        <span className="lp-lang-title" aria-hidden="true">{label}</span>
        {links}
      </nav>
    )
  return (
    <details className="lp-lang-dd">
      <summary aria-label={`${label}: ${cur.name}`} data-track="lp-lang-toggle">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></svg>
        <span lang={cur.code}>{cur.name}</span>
      </summary>
      <nav aria-label={label}>{links}</nav>
    </details>
  )
}

export function LandingHeader({ brand, tag, homeHref, homeLabel, items, login, start, menuOpen, menuClose, navLabel, langs, langLabel }: Props) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false)
        btnRef.current?.focus()
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [open])

  return (
    <header className="lp-header">
      <div className="lp-wrap lp-nav">
        <a href={homeHref} className="lp-brand" aria-label={`${brand} - ${homeLabel}`} data-track="lp-brand">
          <LogoMark size={42} className="lp-mark" />
          <span>
            {brand}
            <small>{tag}</small>
          </span>
        </a>
        <nav id="lp-menu" className="lp-links" data-open={open} aria-label={navLabel}>
          {items.map((i) => (
            <a key={i.track} href={i.href} data-track={i.track} onClick={() => setOpen(false)}>
              {i.label}
            </a>
          ))}
          <LangMenu langs={langs} label={langLabel} variant="inline" onPick={() => setOpen(false)} />
        </nav>
        <div className="lp-actions">
          <LangMenu langs={langs} label={langLabel} variant="menu" />
          <a className="lp-btn lp-outline lp-hide-sm" href={login.href} data-track={login.track}>
            {login.label}
          </a>
          <a className="lp-btn" href={start.href} data-track={start.track}>
            {start.label}
          </a>
          <button
            ref={btnRef}
            type="button"
            className="lp-menu-btn"
            aria-expanded={open}
            aria-controls="lp-menu"
            aria-label={open ? menuClose : menuOpen}
            data-track="lp-menu-toggle"
            onClick={() => setOpen((o) => !o)}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>
    </header>
  )
}
