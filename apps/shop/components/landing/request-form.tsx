"use client"
import { useRef, useState, type FormEvent } from "react"
import { normalizeDigits } from "@snapremote/i18n"
import { createProductRequest, type RequestSource } from "../../lib/requests"
import { cleanPhone, validEmail, validQty, validWhatsapp } from "../../lib/landing/validate"

export type RequestStrings = Record<
  | "name" | "details" | "qty" | "country" | "yourName" | "email" | "whatsapp" | "hint" | "optional" | "submit" | "sending"
  | "okH" | "okP" | "again" | "error" | "errName" | "errQty" | "errEmail" | "errWhatsapp" | "errFix",
  string
>
type Props = { s: RequestStrings; locale: string; countries: { code: string; label: string }[]; defaultCountry: string; source: RequestSource; query?: string; initialName?: string }
type Errs = Partial<Record<"name" | "qty" | "email" | "whatsapp", string>>

export function RequestForm({ s, locale, countries, defaultCountry, source, query, initialName = "" }: Props) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle")
  const [errs, setErrs] = useState<Errs>({})
  const formRef = useRef<HTMLFormElement>(null)
  const keyRef = useRef<string | null>(null)
  const statusRef = useRef<HTMLDivElement>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (state === "sending") return
    const f = new FormData(e.currentTarget)
    const v = (k: string) => String(f.get(k) ?? "").trim()
    const next: Errs = {}
    if (!v("productName")) next.name = s.errName
    const qtyRaw = v("quantity")
    const qty = qtyRaw ? validQty(qtyRaw) : undefined
    if (qtyRaw && qty === null) next.qty = s.errQty
    if (v("email") && !validEmail(v("email"))) next.email = s.errEmail
    if (v("whatsapp") && !validWhatsapp(v("whatsapp"))) next.whatsapp = s.errWhatsapp
    setErrs(next)
    if (Object.keys(next).length) {
      const first = formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")
      first?.focus()
      return
    }
    keyRef.current ??= crypto.randomUUID()
    setState("sending")
    try {
      await createProductRequest(
        {
          productName: v("productName"),
          details: v("details") || undefined,
          quantity: qty ?? undefined,
          country: v("country") || defaultCountry,
          locale,
          name: v("name") || undefined,
          email: v("email") || undefined,
          whatsapp: v("whatsapp") ? cleanPhone(v("whatsapp")) : undefined,
          source,
          query: query || undefined,
          website: v("website"),
        },
        keyRef.current,
      )
      setState("sent")
      keyRef.current = null
      requestAnimationFrame(() => statusRef.current?.focus())
    } catch {
      // The same key is kept for a retry so a double submit stays idempotent.
      setState("error")
    }
  }

  if (state === "sent") {
    return (
      <div className="lp-ok" role="status" tabIndex={-1} ref={statusRef} data-testid="request-ok">
        <h3>{s.okH}</h3>
        <p>{s.okP}</p>
        <button type="button" className="lp-btn lp-outline" data-track="lp-request-again" onClick={() => { formRef.current?.reset(); setState("idle") }}>
          {s.again}
        </button>
      </div>
    )
  }
  const busy = state === "sending"
  const fe = (k: keyof Errs) => (errs[k] ? { "aria-invalid": true, "aria-describedby": `rq-${k}-err` } : {})
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className="lp-form" data-testid="request-form" aria-busy={busy}>
      <label>
        {s.name}
        <input name="productName" required maxLength={200} defaultValue={query ?? ""} autoComplete="off" {...fe("name")} />
        {errs.name && <em id="rq-name-err" className="lp-err">{errs.name}</em>}
      </label>
      <label>
        {s.details} <span className="lp-opt">({s.optional})</span>
        <textarea name="details" maxLength={1000} rows={3} />
      </label>
      <div className="lp-row">
        <label>
          {s.qty} <span className="lp-opt">({s.optional})</span>
          <input name="quantity" inputMode="numeric" maxLength={3} onChange={(e) => (e.currentTarget.value = normalizeDigits(e.currentTarget.value))} {...fe("qty")} />
          {errs.qty && <em id="rq-qty-err" className="lp-err">{errs.qty}</em>}
        </label>
        <label>
          {s.country}
          <select name="country" defaultValue={defaultCountry}>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>{c.label}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        {s.yourName} <span className="lp-opt">({s.optional})</span>
        <input name="name" maxLength={120} autoComplete="name" defaultValue={initialName} />
      </label>
      <div className="lp-row">
        <label>
          {s.email} <span className="lp-opt">({s.optional})</span>
          <input name="email" type="email" inputMode="email" maxLength={200} autoComplete="email" dir="ltr" {...fe("email")} />
          {errs.email && <em id="rq-email-err" className="lp-err">{errs.email}</em>}
        </label>
        <label>
          {s.whatsapp} <span className="lp-opt">({s.optional})</span>
          <input name="whatsapp" type="tel" inputMode="tel" maxLength={24} autoComplete="tel" dir="ltr" placeholder="+46701234567" {...fe("whatsapp")} />
          <small>{s.hint}</small>
          {errs.whatsapp && <em id="rq-whatsapp-err" className="lp-err">{errs.whatsapp}</em>}
        </label>
      </div>
      {/* Honeypot: hidden from people and assistive tech. */}
      <div className="lp-hp" aria-hidden="true">
        <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <div role="alert" className="lp-err-box" hidden={state !== "error" && !Object.keys(errs).length}>
        {state === "error" ? s.error : Object.keys(errs).length ? s.errFix : ""}
      </div>
      <button type="submit" className="lp-btn lp-submit" disabled={busy} data-track="lp-request-submit">
        {busy ? s.sending : s.submit}
      </button>
    </form>
  )
}
