"use client"

import { useState } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { Button } from "@snapremote/ui"
import { api } from "../../lib/api"
import { errorText, field, okText } from "../buy/styles"

/** Zero-result state: ask staff to stock a product. Works without signing in. */
export function RequestProductForm({ locale, country, initial }: { locale: Locale; country: string; initial: string }) {
  const t = createT(locale)
  const [text, setText] = useState(initial)
  const [details, setDetails] = useState("")
  const [contact, setContact] = useState("")
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">("idle")

  if (state === "sent") return <p className={okText}>{t("search.request.sent")}</p>
  return (
    <form
      className="space-y-3 rounded-2xl border border-line-200 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setState("busy")
        try {
          await api.requestProduct({ text: text.trim(), details: details.trim() || undefined, contact: contact.trim() || undefined, country, locale })
          setState("sent")
        } catch {
          setState("error")
        }
      }}
    >
      <h2 className="text-base font-semibold">{t("search.request.title")}</h2>
      <input className={field} required minLength={2} maxLength={200} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("search.request.text")} aria-label={t("search.request.text")} />
      <input className={field} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} placeholder={t("search.request.details")} aria-label={t("search.request.details")} />
      <input className={field} maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} placeholder={t("search.request.contact")} aria-label={t("search.request.contact")} />
      {state === "error" && <p className={errorText}>{t("search.request.error")}</p>}
      <Button type="submit" disabled={state === "busy"} className="w-full">
        {t("search.request.send")}
      </Button>
    </form>
  )
}
