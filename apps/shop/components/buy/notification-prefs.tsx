"use client"

import { useEffect, useState } from "react"
import { isEssentialEmail, type NotificationPreference, type NotificationPreferences } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { currentSubscription, pushSupported, subscribeBrowser, unsubscribeBrowser } from "../../lib/push"
import { AuthGate } from "./auth-gate"
import { errorText, okText } from "./styles"

export function NotificationPrefs({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [data, setData] = useState<NotificationPreferences | null>(null)
  const [pushKey, setPushKey] = useState<string | null>(null)
  const [thisDevice, setThisDevice] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    void (async () => {
      const [prefs, cfg, sub] = await Promise.all([api.getNotificationPrefs(), api.pushConfig(), currentSubscription()])
      setData(prefs); setPushKey(cfg.enabled ? cfg.publicKey : null); setThisDevice(Boolean(sub))
    })().catch(() => setMsg({ ok: false, text: t("buy.prefs.error") }))
  }, [])

  async function toggle(p: NotificationPreference) {
    setMsg(null)
    try {
      setData(await api.updateNotificationPrefs([{ ...p, enabled: !p.enabled }]))
      setMsg({ ok: true, text: t("buy.prefs.saved") })
    } catch { setMsg({ ok: false, text: t("buy.prefs.error") }) }
  }
  async function enablePush() {
    if (!pushKey) return
    setMsg(null)
    try {
      const sub = await subscribeBrowser(pushKey)
      if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys.auth) { setMsg({ ok: false, text: t("buy.push.denied") }); return }
      await api.subscribePush({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } })
      setThisDevice(true); setData(await api.getNotificationPrefs())
    } catch { setMsg({ ok: false, text: t("buy.push.error") }) }
  }
  async function disablePush() {
    setMsg(null)
    try {
      const endpoint = await unsubscribeBrowser()
      if (endpoint) await api.unsubscribePush(endpoint)
      setThisDevice(false); setData(await api.getNotificationPrefs())
    } catch { setMsg({ ok: false, text: t("buy.prefs.error") }) }
  }

  const events = data ? [...new Set(data.preferences.map((p) => p.event))] : []
  const get = (channel: "email" | "push", event: string) => data!.preferences.find((p) => p.channel === channel && p.event === event)!
  const canPush = pushSupported() && pushKey !== null

  return (
    <div className="mx-auto w-full max-w-md space-y-3 p-4" data-testid="notification-prefs">
      <h1 className="text-xl font-semibold">{t("buy.prefs.title")}</h1>
      <p className="text-sm text-ink-600">{t("buy.prefs.intro")}</p>
      {msg && <p className={msg.ok ? okText : errorText} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-2 py-4 text-sm">
          <span>{!canPush ? t("buy.prefs.pushUnavailable") : thisDevice ? t("buy.prefs.pushOn") : t("buy.prefs.pushOff")}</span>
          {canPush && (thisDevice
            ? <Button variant="outline" className="h-11" onClick={() => void disablePush()}>{t("buy.prefs.pushDisable")}</Button>
            : <Button className="h-11" onClick={() => void enablePush()} data-testid="prefs-push-enable">{t("buy.push.enable")}</Button>)}
        </CardContent>
      </Card>
      {data && (
        <Card>
          <CardContent className="py-2">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-ink-600">
                  <th className="py-2 text-start font-medium" />
                  <th className="w-16 py-2 text-center font-medium">{t("buy.prefs.email")}</th>
                  <th className="w-16 py-2 text-center font-medium">{t("buy.prefs.push")}</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e} className="border-t border-line-200">
                    <td className="py-3 pe-2">{t(`buy.prefs.event.${e}` as MessageKey)}</td>
                    {(["email", "push"] as const).map((c) => {
                      const p = get(c, e)
                      return (
                        <td key={c} className="text-center">
                          <input type="checkbox" className="size-6 accent-brand-600" checked={p.enabled} disabled={isEssentialEmail(c, e)} onChange={() => void toggle(p)} aria-label={`${t(`buy.prefs.event.${e}` as MessageKey)}: ${t(c === "email" ? "buy.prefs.email" : "buy.prefs.push")}`} data-testid={`pref-${c}-${e}`} />
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
