"use client"
import { useRef, useState, type FormEvent } from "react"
import { createContactMessage } from "../../lib/requests"
import { cleanPhone, validEmail, validWhatsapp } from "../../lib/landing/validate"

export type ContactStrings = Record<"name" | "email" | "whatsapp" | "message" | "reach" | "submit" | "sending" | "ok" | "error" | "errMessage" | "errReach" | "errEmail" | "errWhatsapp" | "optional", string>

export function ContactForm({ s, locale }: { s: ContactStrings; locale: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle")
  const [errs, setErrs] = useState<Record<string, string>>({})
  const keyRef = useRef<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (state === "sending") return
    const f = new FormData(e.currentTarget)
    const v = (k: string) => String(f.get(k) ?? "").trim()
    const next: Record<string, string> = {}
    if (!v("message")) next.message = s.errMessage
    if (!v("email") && !v("whatsapp")) next.reach = s.errReach
    if (v("email") && !validEmail(v("email"))) next.email = s.errEmail
    if (v("whatsapp") && !validWhatsapp(v("whatsapp"))) next.whatsapp = s.errWhatsapp
    setErrs(next)
    if (Object.keys(next).length) return
    keyRef.current ??= crypto.randomUUID()
    setState("sending")
    try {
      await createContactMessage(
        { name: v("name") || undefined, email: v("email") || undefined, whatsapp: v("whatsapp") ? cleanPhone(v("whatsapp")) : undefined, message: v("message"), locale, source: "contact", website: v("website") },
        keyRef.current,
      )
      keyRef.current = null
      setState("sent")
    } catch {
      setState("error")
    }
  }
  if (state === "sent") return <p className="lp-ok" role="status" data-testid="contact-ok">{s.ok}</p>
  const busy = state === "sending"
  const bad = (k: string) => (errs[k] ? { "aria-invalid": true } : {})
  return (
    <form noValidate onSubmit={onSubmit} className="lp-form" data-testid="contact-form" aria-busy={busy}>
      <label>{s.name} <span className="lp-opt">({s.optional})</span><input name="name" maxLength={120} autoComplete="name" /></label>
      <div className="lp-row">
        <label>{s.email}<input name="email" type="email" inputMode="email" dir="ltr" autoComplete="email" {...bad("email")} />{errs.email && <em className="lp-err">{errs.email}</em>}</label>
        <label>{s.whatsapp}<input name="whatsapp" type="tel" inputMode="tel" dir="ltr" placeholder="+46701234567" autoComplete="tel" {...bad("whatsapp")} />{errs.whatsapp && <em className="lp-err">{errs.whatsapp}</em>}</label>
      </div>
      {errs.reach ? <em className="lp-err">{errs.reach}</em> : <small>{s.reach}</small>}
      <label>{s.message}<textarea name="message" rows={5} maxLength={2000} {...bad("message")} />{errs.message && <em className="lp-err">{errs.message}</em>}</label>
      <div className="lp-hp" aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <div role="alert" className="lp-err-box" hidden={state !== "error"}>{state === "error" ? s.error : ""}</div>
      <button type="submit" className="lp-btn lp-submit" disabled={busy} data-track="lp-contact-submit">{busy ? s.sending : s.submit}</button>
    </form>
  )
}
