"use client"

import { useEffect, useState } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { currentSubscription, pushSupported, subscribeBrowser } from "../../lib/push"
import { errorText, okText } from "./styles"

const DISMISS_KEY = "sr.push.dismissed"

/** Opt-in card shown once after a placed order. Hidden when unsupported, already subscribed, blocked, or dismissed. */
export function PushOptIn({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [state, setState] = useState<"hidden" | "ask" | "busy" | "done" | "denied" | "error">("hidden")
  const [key, setKey] = useState<string | null>(null)

  useEffect(() => {
    if (!pushSupported() || localStorage.getItem(DISMISS_KEY) || Notification.permission === "denied") return
    void (async () => {
      const [cfg, existing] = await Promise.all([api.pushConfig(), currentSubscription()])
      if (cfg.enabled && cfg.publicKey && !existing) { setKey(cfg.publicKey); setState("ask") }
    })().catch(() => undefined)
  }, [])

  async function enable() {
    if (!key) return
    setState("busy")
    try {
      const sub = await subscribeBrowser(key)
      if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys.auth) { setState("denied"); return }
      await api.subscribePush({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } })
      setState("done")
    } catch { setState("error") }
  }
  const later = () => { localStorage.setItem(DISMISS_KEY, "1"); setState("hidden") }

  if (state === "hidden") return null
  if (state === "done") return <p className={okText} role="status">{t("buy.push.done")}</p>
  if (state === "denied") return <p className={errorText} role="alert">{t("buy.push.denied")}</p>
  return (
    <Card data-testid="push-optin">
      <CardContent className="space-y-2 py-4 text-sm">
        <p className="font-semibold">{t("buy.push.title")}</p>
        <p className="text-ink-600">{t("buy.push.body")}</p>
        {state === "error" && <p className={errorText} role="alert">{t("buy.push.error")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button className="h-11" onClick={() => void enable()} disabled={state === "busy"} data-testid="push-enable">{t("buy.push.enable")}</Button>
          <Button variant="outline" className="h-11" onClick={later}>{t("buy.push.later")}</Button>
        </div>
      </CardContent>
    </Card>
  )
}
