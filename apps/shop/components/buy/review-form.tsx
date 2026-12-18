"use client"

import { useRef, useState } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { Button } from "@snapremote/ui"
import { api } from "../../lib/api"
import { errorText, field, okText } from "./styles"

/** Star rating plus optional comments for one delivered delivery. One key per attempt, so a double tap replays. */
export function ReviewForm({ locale, deliveryId, recipientName, onDone }: { locale: Locale; deliveryId: string; recipientName?: string | null; onDone?: () => void }) {
  const t = createT(locale)
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState("")
  const [recipient, setRecipient] = useState("")
  const [busy, setBusy] = useState(false)
  const [state, setState] = useState<"idle" | "done" | "dup" | "err">("idle")
  const key = useRef<string>(crypto.randomUUID())

  async function submit() {
    if (!rating) return
    setBusy(true)
    try {
      await api.createReview({ deliveryId, rating, comment: comment || undefined, recipientFeedback: recipient || undefined, idempotencyKey: key.current })
      setState("done")
      onDone?.()
    } catch (e) {
      setState((e as { code?: string }).code === "already_reviewed" ? "dup" : "err")
    } finally {
      setBusy(false)
    }
  }

  if (state === "done") return <p className={okText} role="status">{t("buy.reviews.thanks")}</p>
  if (state === "dup") return <p className={okText} role="status">{t("buy.reviews.alreadyDone")}</p>
  return (
    <div className="space-y-3" data-testid="review-form">
      <p className="text-sm font-medium">{t("buy.reviews.rate")}</p>
      <div className="flex gap-1" role="radiogroup" aria-label={t("buy.reviews.rating")}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={String(n)} onClick={() => setRating(n)}
            className={`h-11 w-11 rounded-lg border text-xl ${rating >= n ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line-200 text-ink-600"}`}>
            {rating >= n ? "★" : "☆"}
          </button>
        ))}
      </div>
      <label className="block space-y-1 text-sm">
        <span>{t("buy.reviews.comment")}</span>
        <textarea className={`${field} h-24 py-2`} dir="auto" maxLength={2000} value={comment} placeholder={t("buy.reviews.commentPh")} onChange={(e) => setComment(e.target.value)} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>{t("buy.reviews.recipient")}{recipientName ? ` (${recipientName})` : ""}</span>
        <textarea className={`${field} h-20 py-2`} dir="auto" maxLength={2000} value={recipient} placeholder={t("buy.reviews.recipientPh")} onChange={(e) => setRecipient(e.target.value)} />
      </label>
      {state === "err" && <p className={errorText} role="alert">{t("buy.reviews.error")}</p>}
      <Button className="h-11 w-full" disabled={busy || !rating} onClick={submit}>{t("buy.reviews.submit")}</Button>
    </div>
  )
}
