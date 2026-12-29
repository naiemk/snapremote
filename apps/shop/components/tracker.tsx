"use client"

import { usePathname, useSearchParams } from "next/navigation"
import { Suspense, useEffect } from "react"
import { safePath, scrubLabel } from "@snapremote/schemas/analytics-scrub"

/*
 * First-party, cookieless analytics. Nothing is stored in the browser: no cookie, no localStorage id. The server derives the
 * visitor and session from the request (see apps/api/src/analytics/service.ts). Events are queued and sent in batches every
 * 5 s and when the tab is hidden. Input values are never read; labels are scrubbed here and again on the server.
 */
type Ev = Record<string, unknown>
type Props = Record<string, string | number | boolean>

const ENABLED = process.env.NEXT_PUBLIC_ANALYTICS !== "off"
const URL_PATH = "/v1/analytics/events"
const queue: Ev[] = []
let started = false

const off = () => typeof navigator === "undefined" || !ENABLED || navigator.doNotTrack === "1"

/** Buyer region from the picker cookie (the old sr-country cookie is gone); sent as an event prop. */
function region(): string | undefined {
  const m = /(?:^|;\s*)sr-region=(NA|EU|AE|TR|SE)(?:;|$)/.exec(document.cookie)
  return m ? m[1] : undefined
}

function base(): Ev {
  const lang = document.documentElement.lang
  return { path: safePath(location.pathname), locale: ["en", "sv", "fa", "tr"].includes(lang) ? lang : undefined, vw: Math.round(window.innerWidth), docH: Math.round(document.documentElement.scrollHeight) }
}

function push(e: Ev) {
  if (off()) return
  const r = region()
  queue.push({ ...base(), ...e, ...(r ? { props: { ...(e.props as Props | undefined), region: r } } : {}) })
  if (queue.length >= 50) flush()
}

export function flush() {
  if (queue.length === 0) return
  const body = JSON.stringify({ events: queue.splice(0, 50) })
  const ok = navigator.sendBeacon?.(URL_PATH, new Blob([body], { type: "application/json" }))
  if (!ok) void fetch(URL_PATH, { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {})
  if (queue.length) flush()
}

/** A named funnel or custom event, e.g. track("add_to_cart", { slug }). Safe to call during SSR (does nothing). */
export function track(name: string, props?: Props) {
  if (typeof window === "undefined") return
  push({ type: "event", name, props })
}

const TARGET = "a,button,[role=button],[data-track]"

function onClick(ev: MouseEvent) {
  const t = ev.target instanceof Element ? ev.target.closest(TARGET) : null
  if (!t) return
  const tag = t.tagName.toLowerCase()
  const doc = document.documentElement
  const w = Math.max(doc.scrollWidth, 1)
  const h = Math.max(doc.scrollHeight, 1)
  const isField = tag === "input" || tag === "textarea" || tag === "select"
  // Only elements marked data-track get a label (their aria-label, else their text). Free text can be a name or an address.
  const trackId = t.getAttribute("data-track")
  const raw = isField || !trackId ? "" : (t.getAttribute("aria-label") ?? t.textContent ?? "")
  const href = tag === "a" ? safePath((t as HTMLAnchorElement).getAttribute("href") ?? "") : undefined
  push({
    type: "click",
    element: { label: scrubLabel(raw) || undefined, tag, track: trackId ?? undefined, href: href || undefined },
    xPct: Math.min(100, Math.max(0, Math.round(((ev.pageX / w) * 100) * 10) / 10)),
    yPct: Math.min(100, Math.max(0, Math.round(((ev.pageY / h) * 100) * 10) / 10)),
  })
}

function start() {
  if (started) return
  started = true
  document.addEventListener("click", onClick, { capture: true })
  setInterval(flush, 5000)
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush() })
  addEventListener("pagehide", flush)
}

function Views() {
  const path = usePathname()
  const search = useSearchParams()
  const utm = search.get("utm_source")
  useEffect(() => {
    if (off()) return
    start()
    let ref = ""
    try { ref = document.referrer && new URL(document.referrer).host !== location.host ? document.referrer : "" } catch { /* ignore malformed referrer */ }
    const props: Props = {}
    if (utm) props.utm_source = utm.slice(0, 60)
    push({ type: "pageview", referrer: ref || undefined, props: Object.keys(props).length ? props : undefined })
  }, [path, utm])
  return null
}

export function Tracker() {
  return <Suspense fallback={null}><Views /></Suspense>
}

/** Fire one event when a server-rendered page mounts, e.g. product_view on the product page. */
export function TrackOnMount({ name, props }: { name: string; props?: Props }) {
  useEffect(() => { track(name, props) }, [])
  return null
}
