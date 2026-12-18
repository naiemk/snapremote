"use client"

import { useEffect, useState, type ReactNode } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { errorText, field, okText } from "./styles"

/** Renders children once the buyer is signed in (email OTP); otherwise the sign-in form. Browsing stays open. */
export function AuthGate({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = createT(locale)
  const [state, setState] = useState<"loading" | "out" | "in">("loading")
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)

  useEffect(() => {
    api.session().then((s) => setState(s?.user ? "in" : "out"), () => setState("out"))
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
        {err && <p className={errorText} role="alert">{t("buy.signin.error")}</p>}
      </CardContent>
    </Card>
  )
}
