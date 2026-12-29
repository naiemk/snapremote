"use client"
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { matchIntent, type Intent } from "../../lib/landing/bot"

export type ChatStrings = {
  name: string; sub: string; open: string; close: string; log: string; send: string; ph: string; input: string; note: string; greet: string
  you: string; bot: string
  chips: { id: Intent; label: string }[]
  answers: Record<Intent | "fallback", string>
  links: { notfound: string; email: string; wa: string; page: string; req: string; contact: string }
}
type Action = { label: string; href: string; track: string }
type Msg = { from: "bot" | "user"; text: string; actions?: Action[] }
type Props = { s: ChatStrings; requestHref: string; contactHref: string; whatsappHref: string | null; email: string }

const FOCUSABLE = "button:not([disabled]),a[href],input:not([disabled])"

export function Chat({ s, requestHref, contactHref, whatsappHref, email }: Props) {
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState<Msg[]>([{ from: "bot", text: s.greet }])
  const panelRef = useRef<HTMLDivElement>(null)
  const launchRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const logRef = useRef<HTMLDivElement>(null)

  const close = useCallback(() => {
    setOpen(false)
    launchRef.current?.focus()
  }, [])

  // Body scroll lock while the sheet is open on small screens.
  useEffect(() => {
    if (!open) return
    const mq = window.matchMedia("(max-width: 650px)")
    const prev = document.body.style.overflow
    if (mq.matches) document.body.style.overflow = "hidden"
    inputRef.current?.focus()
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgs, open])

  const actionsFor = (i: Intent | "fallback"): Action[] => {
    const l = s.links
    if (i === "notfound") return [{ label: l.notfound, href: requestHref, track: "lp-chat-request" }]
    if (i === "human") {
      const a: Action[] = [{ label: l.email, href: `mailto:${email}`, track: "lp-chat-email" }]
      if (whatsappHref) a.unshift({ label: l.wa, href: whatsappHref, track: "lp-chat-whatsapp" })
      a.push({ label: l.page, href: contactHref, track: "lp-chat-contact" })
      return a
    }
    if (i === "fallback") return [{ label: l.req, href: requestHref, track: "lp-chat-request" }, { label: l.contact, href: contactHref, track: "lp-chat-contact" }]
    return []
  }
  const reply = (i: Intent | "fallback"): Msg => ({ from: "bot", text: s.answers[i], actions: actionsFor(i) })

  const ask = (text: string, intent: Intent | null) => setMsgs((m) => [...m, { from: "user", text }, reply(intent ?? "fallback")])
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const v = inputRef.current?.value.trim() ?? ""
    if (!v) return
    ask(v, matchIntent(v))
    if (inputRef.current) inputRef.current.value = ""
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation()
      close()
      return
    }
    if (e.key !== "Tab") return
    const els = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    if (!els.length) return
    const first = els[0]!
    const last = els[els.length - 1]!
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    }
    else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <>
      <button
        ref={launchRef}
        type="button"
        className="lp-chat-launch"
        aria-label={s.open}
        hidden={open}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-track="lp-chat-open"
        onClick={() => setOpen(true)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
        </svg>
        <span>{s.open}</span>
      </button>
      <div
        ref={panelRef}
        className="lp-chat-panel"
        role="dialog"
        aria-modal="true"
        aria-label={s.name}
        hidden={!open}
        onKeyDown={onKeyDown}
        data-testid="chat-panel"
      >
        <div className="lp-chat-head">
          <span className="lp-chat-avatar" aria-hidden="true">K</span>
          <div>
            <strong>{s.name}</strong>
            <small>{s.sub}</small>
          </div>
          <button type="button" className="lp-chat-close" aria-label={s.close} data-track="lp-chat-close" onClick={close}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="lp-chat-log" ref={logRef} role="log" aria-live="polite" aria-label={s.log}>
          {msgs.map((m, n) => (
            <div key={n} className={`lp-chat-msg${m.from === "user" ? " lp-user" : ""}`}>
              <span className="lp-sr">{m.from === "user" ? s.you : s.bot}: </span>
              {m.text}
              {m.actions?.map((a) => (
                <a key={a.track} href={a.href} data-track={a.track} onClick={a.href.startsWith("http") ? undefined : close}>
                  {a.label}
                </a>
              ))}
            </div>
          ))}
        </div>
        <div className="lp-chat-quick">
          {s.chips.map((c) => (
            <button key={c.id} type="button" data-track={`lp-chat-chip-${c.id}`} onClick={() => ask(c.label, c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        <form className="lp-chat-form" onSubmit={onSubmit}>
          <input ref={inputRef} name="q" aria-label={s.input} placeholder={s.ph} maxLength={200} autoComplete="off" enterKeyHint="send" />
          <button type="submit" data-track="lp-chat-send">{s.send}</button>
        </form>
        <p className="lp-chat-note">{s.note}</p>
      </div>
    </>
  )
}
