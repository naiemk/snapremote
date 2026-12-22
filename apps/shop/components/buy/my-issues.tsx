"use client"

import { useSearchParams } from "next/navigation"
import { useCallback, useEffect, useState, type FormEvent } from "react"
import type { BuyerCareIssue, CareIssue } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Badge, Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { AuthGate } from "./auth-gate"
import { errorText, field, okText } from "./styles"

export function MyIssues({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale} guest="accept"><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const sel = useSearchParams().get("issue")
  const [issues, setIssues] = useState<CareIssue[] | null>(null)
  const [open, setOpen] = useState<BuyerCareIssue | null>(null)
  const [reply, setReply] = useState("")
  const [err, setErr] = useState(false)

  const load = useCallback((id: string) => api.getIssue(id).then(setOpen, () => setErr(true)), [])
  useEffect(() => { api.listIssues().then((r) => setIssues(r.issues), () => setErr(true)) }, [])
  useEffect(() => { if (sel) void load(sel) }, [sel, load])

  async function send(e: FormEvent) {
    e.preventDefault()
    if (!open) return
    try {
      setOpen(await api.replyIssue(open.id, reply))
      setReply("")
    } catch { setErr(true) }
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-3 p-4" data-testid="my-issues">
      <h1 className="text-xl font-semibold">{t("buy.care.myIssues")}</h1>
      {err && <p className={errorText} role="alert">{t("buy.care.error")}</p>}
      {open && (
        <Card>
          <CardContent className="space-y-3 py-4" data-testid="issue-thread">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate font-medium" dir="auto">{open.ref} · {open.subject}</p>
              <Badge>{t(`buy.care.status.${open.status}` as MessageKey)}</Badge>
            </div>
            <ul className="space-y-2 text-sm">
              {open.messages.map((m) => (
                <li key={m.id} className={m.authorKind === "buyer" ? "rounded-lg bg-brand-50 p-2" : "rounded-lg bg-ink-50 p-2"}>
                  <p className="text-xs text-ink-600">{m.authorKind === "buyer" ? t("buy.care.you") : t("buy.care.team")}</p>
                  <p dir="auto">{m.body}</p>
                </li>
              ))}
            </ul>
            {open.status !== "resolved" && (
              <form onSubmit={send} className="space-y-2">
                <textarea className={`${field} h-20 py-2`} dir="auto" required aria-label={t("buy.care.reply")} value={reply} onChange={(e) => setReply(e.target.value)} />
                <Button type="submit" className="h-11 w-full">{t("buy.care.send")}</Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}
      {issues && issues.length === 0 && <p className={okText}>{t("buy.care.none")}</p>}
      {issues?.map((i) => (
        <a key={i.id} href={`/account/issues?issue=${i.id}`} className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-line-200 bg-white p-3 text-sm">
          <span className="min-w-0 truncate" dir="auto">{i.ref} · {i.subject}</span>
          <Badge>{t(`buy.care.status.${i.status}` as MessageKey)}</Badge>
        </a>
      ))}
    </div>
  )
}
