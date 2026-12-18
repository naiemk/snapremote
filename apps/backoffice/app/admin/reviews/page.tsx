import { randomUUID } from "node:crypto"
import Link from "next/link"
import { Badge, Card, CardContent, Input } from "@snapremote/ui"
import type { AdminReviewDto } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { moderateReview } from "./actions"

export const dynamic = "force-dynamic"
const STATES = ["pending", "published", "rejected"] as const
type State = (typeof STATES)[number]

export default async function Page({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  const staff = await requireScope("reviews:read")
  const { t } = await getT()
  const q = await searchParams
  const state: State = (STATES as readonly string[]).includes(q.state ?? "") ? (q.state as State) : "pending"
  const { reviews } = await apiJson<{ reviews: AdminReviewDto[] }>("GET", `/v1/admin/reviews?state=${state}`)
  const write = can(staff, "reviews:moderate")
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.reviews.title")}</h1>
      <p className="text-xs text-ink-600">{t("bo.reviews.hint")}</p>
      <nav className="flex gap-2 text-sm">
        {STATES.map((s) => (
          <Link key={s} href={`/admin/reviews?state=${s}`} className={`rounded-md border px-3 py-1.5 ${s === state ? "border-brand-600 bg-brand-50" : "border-line-200"}`}>{t(`bo.reviews.tab.${s}`)}</Link>
        ))}
      </nav>
      {reviews.length === 0 && <p className="text-sm text-ink-600">{t("bo.reviews.empty")}</p>}
      {reviews.map((r) => (
        <Card key={r.id}>
          <CardContent className="space-y-2 py-4 text-sm" data-testid="review-row">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-brand-700" aria-label={`${r.rating}/5`}>{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</span>
              <Badge variant="outline">{t(`bo.reviews.tab.${r.state}`)}</Badge>
              <span className="text-xs text-ink-600">{t("bo.reviews.order")}: {r.orderRef} · {t("bo.reviews.buyer")}: {r.userEmail ?? r.userId}</span>
            </div>
            {r.comment && <p dir="auto">{r.comment}</p>}
            {r.recipientFeedback && <p className="text-ink-600" dir="auto">{t("bo.reviews.recipient")}: {r.recipientFeedback}</p>}
            {r.moderationNote && <p className="text-xs text-ink-600" dir="auto">{t("bo.reviews.noteShown", { note: r.moderationNote })}</p>}
            {write && (
              <div className="flex flex-wrap gap-2">
                {(["publish", "reject"] as const).filter((d) => (d === "publish" ? r.state !== "published" : r.state !== "rejected")).map((d) => (
                  <ActionForm key={d} action={moderateReview} submit={t(`bo.reviews.${d}`)} variant={d === "reject" ? "outline" : "default"}>
                    <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="decision" value={d} />
                    <Input name="note" maxLength={500} placeholder={t("bo.reviews.notePh")} aria-label={t("bo.reviews.note")} className="h-9 w-56" />
                  </ActionForm>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
