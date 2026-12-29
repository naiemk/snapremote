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
  langs: { code: string; name: string; href: string; current: boolean }[]
}

export function LandingHeader({ brand, tag, homeHref, homeLabel, items, login, start, menuOpen, menuClose, navLabel, langs }: Props) {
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
          <span className="lp-langs-m">
            {langs.map((l) => (
              <a key={l.code} href={l.href} data-track={`lp-lang-${l.code}`} aria-current={l.current ? "true" : undefined} hrefLang={l.code} onClick={() => setOpen(false)}>
                {l.name}
              </a>
            ))}
          </span>
        </nav>
        <div className="lp-actions">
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
