"use client"

import { useEffect, useState } from "react"
import type { AccountProfile } from "@snapremote/schemas"
import { LOCALES, LOCALE_NAMES, createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api, ApiFail } from "../../lib/api"
import { AuthGate } from "./auth-gate"
import { errorText, field, okText } from "./styles"

export function AccountSettings({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [acct, setAcct] = useState<AccountProfile | null>(null)
  const [name, setName] = useState("")
  const [lang, setLang] = useState<Locale>(locale)
  const [phone, setPhone] = useState("")
  const [marketing, setMarketing] = useState(false)
  const [confirm, setConfirm] = useState("")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [delMsg, setDelMsg] = useState<{ ok: boolean; text: string } | null>(null)

  function load(a: AccountProfile) {
    setAcct(a); setName(a.name ?? ""); setLang(a.locale); setPhone(a.phone ?? ""); setMarketing(a.marketingConsent)
  }
  useEffect(() => {
    api.getAccount().then(load, () => setMsg({ ok: false, text: t("buy.acct.error") }))
  }, [])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null)
    const p = phone.trim()
    if (p && !/^\+[1-9]\d{6,14}$/.test(p)) { setMsg({ ok: false, text: t("buy.acct.phoneInvalid") }); return }
    try {
      load(await api.updateAccount({ ...(name.trim() ? { name: name.trim() } : {}), locale: lang, phone: p || null, marketingConsent: marketing }))
      setMsg({ ok: true, text: t("buy.acct.saved") })
    } catch { setMsg({ ok: false, text: t("buy.acct.error") }) }
  }

  async function download() {
    try {
      const data = await api.exportAccount()
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }))
      const a = document.createElement("a")
      a.href = url; a.download = "snapremote-data.json"; a.click()
      URL.revokeObjectURL(url)
    } catch { setMsg({ ok: false, text: t("buy.acct.error") }) }
  }

  async function requestDelete(e: React.FormEvent) {
    e.preventDefault()
    setDelMsg(null)
    try {
      await api.requestDeletion(confirm.trim())
      setDelMsg({ ok: true, text: t("buy.acct.deletePending") })
      setAcct(await api.getAccount())
    } catch (err) {
      const code = err instanceof ApiFail ? err.code : ""
      setDelMsg({ ok: false, text: code === "deletion_blocked" ? t("buy.acct.deleteBlocked") : code === "confirmation_mismatch" ? t("buy.acct.mismatch") : t("buy.acct.error") })
    }
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-4 p-4" data-testid="account-settings">
      <h1 className="text-xl font-semibold">{t("buy.acct.title")}</h1>
      <p className="text-sm text-ink-600">{t("buy.acct.intro")}</p>
      {acct && (
        <Card>
          <CardContent className="py-4">
            <form onSubmit={(e) => void save(e)} className="space-y-3">
              <label className="block space-y-1 text-sm">
                <span>{t("buy.acct.name")}</span>
                <input className={field} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="acct-name" />
              </label>
              <label className="block space-y-1 text-sm">
                <span>{t("buy.acct.language")}</span>
                <select className={field} value={lang} onChange={(e) => setLang(e.target.value as Locale)} data-testid="acct-lang">
                  {LOCALES.map((l) => <option key={l} value={l}>{LOCALE_NAMES[l]}</option>)}
                </select>
              </label>
              <label className="block space-y-1 text-sm">
                <span>{t("buy.acct.phone")}</span>
                <input className={field} dir="ltr" inputMode="tel" value={phone} placeholder={t("buy.acct.phonePh")} onChange={(e) => setPhone(e.target.value)} data-testid="acct-phone" />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-brand-600" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} data-testid="acct-marketing" />
                <span>{t("buy.acct.marketing")}</span>
              </label>
              {msg && <p className={msg.ok ? okText : errorText} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
              <Button type="submit" className="h-11 w-full" data-testid="acct-save">{t("buy.acct.save")}</Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="space-y-2 py-4 text-sm">
          <h2 className="font-medium">{t("buy.acct.exportTitle")}</h2>
          <p className="text-ink-600">{t("buy.acct.exportBody")}</p>
          <Button variant="outline" className="h-11 w-full" onClick={() => void download()} data-testid="acct-export">{t("buy.acct.exportTitle")}</Button>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="py-4 text-sm">
          <form onSubmit={(e) => void requestDelete(e)} className="space-y-2">
            <h2 className="font-medium">{t("buy.acct.deleteTitle")}</h2>
            <p className="text-ink-600">{t("buy.acct.deleteBody")}</p>
            {acct?.deletionRequest ? (
              <p className={okText} role="status">{t("buy.acct.deletePending")}</p>
            ) : (
              <>
                <label className="block space-y-1">
                  <span>{t("buy.acct.confirmLabel")}</span>
                  <input className={field} dir="ltr" type="email" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="acct-delete-confirm" />
                </label>
                {delMsg && <p className={delMsg.ok ? okText : errorText} role={delMsg.ok ? "status" : "alert"}>{delMsg.text}</p>}
                <Button type="submit" variant="outline" className="h-11 w-full" disabled={!confirm.trim()} data-testid="acct-delete">{t("buy.acct.deleteButton")}</Button>
              </>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
