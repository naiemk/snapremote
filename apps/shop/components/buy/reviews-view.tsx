"use client"

import { useCallback, useEffect, useState } from "react"
import type { ReviewDto, ReviewPromptDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Badge, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { AuthGate } from "./auth-gate"
import { ReviewForm } from "./review-form"

export function ReviewsView({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [data, setData] = useState<{ reviews: ReviewDto[]; pending: ReviewPromptDto[] } | null>(null)
  const load = useCallback(() => { api.listMyReviews().then(setData).catch(() => setData({ reviews: [], pending: [] })) }, [])
  useEffect(load, [load])
  if (!data) return null
  return (
    <div className="mx-auto max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">{t("buy.reviews.title")}</h1>
      {data.pending.map((p) => (
        <Card key={p.deliveryId}>
          <CardContent className="space-y-3 py-4" data-testid="review-prompt">
            <div>
              <p className="font-medium">{t("buy.reviews.promptTitle")}</p>
              <p className="text-sm text-ink-600" dir="auto">{t("buy.reviews.promptBody", { name: p.recipientName ?? p.deliveryRef })}</p>
            </div>
            <ReviewForm locale={locale} deliveryId={p.deliveryId} recipientName={p.recipientName} onDone={load} />
          </CardContent>
        </Card>
      ))}
      <h2 className="text-base font-semibold">{t("buy.reviews.yours")}</h2>
      {data.reviews.length === 0 && <p className="text-sm text-ink-600">{t("buy.reviews.none")}</p>}
      {data.reviews.map((r) => (
        <Card key={r.id}>
          <CardContent className="space-y-1 py-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span aria-label={`${r.rating}/5`} className="text-brand-700">{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</span>
              <Badge variant="outline">{t(`buy.reviews.state.${r.state}` as MessageKey)}</Badge>
            </div>
            {r.comment && <p dir="auto">{r.comment}</p>}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
