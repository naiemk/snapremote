"use client"

import { useEffect, useState, type ReactNode } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { errorText, field, okText } from "./styles"

/**
 * Renders children once the buyer is signed in (email OTP); otherwise the sign-in form. Browsing stays open.
 * An anonymous (guest) session counts as signed out unless `guest` is set: "accept" lets an existing guest through,
 * "create" also starts a guest session silently when there is none, and "lazy" renders the children with no session at all
 * (the caller starts the guest with `api.ensureGuest()` on its first write, so browsing creates no guest rows).
 */
export function AuthGate({ locale, children, guest }: { locale: Locale; children: ReactNode; guest?: "create" | "accept" | "lazy" }) {
  const t = createT(locale)
  const [state, setState] = useState<"loading" | "out" | "in">("loading")
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  const [googleOn, setGoogleOn] = useState(false)
  const [googleErr, setGoogleErr] = useState(false)

  useEffect(() => {
    api.session().then(
      async (s) => {
        if (s?.user && (!s.user.isAnonymous || guest)) return setState("in")
        if (!s?.user && guest === "lazy") return setState("in")
        if (!s?.user && guest === "create") {
          try { await api.signInAnonymous(); return setState("in") } catch { /* fall back to the sign-in form */ }
        }
        setState("out")
      },
      () => setState("out"),
    )
    api.authConfig().then((c) => setGoogleOn(c.google), () => setGoogleOn(false))
    // Better Auth redirects back with ?error=... when the Google callback is refused (e.g. a staff account)
    if (new URLSearchParams(window.location.search).has("error")) setGoogleErr(true)
  }, [])

  if (state === "loading") return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (state === "in") return <>{children}</>

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(false)
    try { await api.sendOtp(email.trim()); setSent(true) } catch { setErr(true) } finally { setBusy(false) }
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(false)
    try { await api.verifyOtp(email.trim(), code.trim()); setState("in") } catch { setErr(true) } finally { setBusy(false) }
  }
  async function google() {
    setBusy(true); setErr(false); setGoogleErr(false)
    try {
      const here = new URL(window.location.href)
      here.searchParams.delete("error")
      const r = await api.signInGoogle(here.pathname + here.search)
      if (!r.url) throw new Error("no url")
      window.location.assign(r.url)
    } catch { setGoogleErr(true); setBusy(false) }
  }
  return (
    <Card>
      <CardContent className="space-y-3 py-5">
        <h2 className="text-lg font-semibold">{t("buy.signin.title")}</h2>
        <p className="text-sm text-ink-600">{t("buy.signin.intro")}</p>
        {!sent ? (
          <form onSubmit={send} className="space-y-3">
            <label className="block text-sm">
              {t("buy.signin.email")}
              <input className={field} type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" data-testid="signin-email" />
            </label>
            <Button type="submit" className="h-11 w-full" disabled={busy} data-testid="signin-send">{t("buy.signin.send")}</Button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-3">
            <p className={okText}>{t("buy.signin.sent", { email })}</p>
            <label className="block text-sm">
              {t("buy.signin.code")}
              <input className={field} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" data-testid="signin-code" />
            </label>
            <Button type="submit" className="h-11 w-full" disabled={busy} data-testid="signin-verify">{t("buy.signin.verify")}</Button>
          </form>
        )}
        {googleOn && !sent && (
          <Button type="button" variant="outline" className="h-11 w-full" disabled={busy} onClick={google} data-testid="signin-google">{t("buy.signin.google")}</Button>
        )}
        {googleErr && <p className={errorText} role="alert">{t("buy.signin.googleError")}</p>}
        {err && <p className={errorText} role="alert">{t("buy.signin.error")}</p>}
      </CardContent>
    </Card>
  )
}
