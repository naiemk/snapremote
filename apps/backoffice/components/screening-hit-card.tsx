import type { When } from "../lib/locale"
import { randomUUID } from "node:crypto"
import Link from "next/link"
import { Badge, Card, CardContent, Input } from "@snapremote/ui"
import type { ScreeningHitDto } from "@snapremote/schemas"
import type { createT } from "@snapremote/i18n"
import { ActionForm } from "./action-form"
import { resolveHit } from "../app/admin/compliance/actions"

/** One screening hit with its match details; `canResolve` adds the clear / confirm forms (compliance:review). */
export function ScreeningHitCard({ h, t, when, canResolve, orderHref }: { h: ScreeningHitDto; t: ReturnType<typeof createT>; when: When; canResolve: boolean; orderHref?: string }) {
  return (
    <Card>
      <CardContent className="space-y-2 py-4 text-sm" data-testid="hit-row">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={h.status === "open" ? "destructive" : "outline"}>{t(`bo.compliance.status.${h.status}`)}</Badge>
          <Badge variant="outline">{h.subjectType}</Badge>
          <span>{t("bo.compliance.subject")}: <b dir="auto">{h.subjectName}</b></span>
          <span>{t("bo.compliance.matched")}: <b dir="auto">{h.matchedName}</b></span>
          <span>{t("bo.compliance.listName")}: {h.listName}</span>
          <span>{t("bo.compliance.score")}: {h.score}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-ink-600">
          <span>
            {t("bo.compliance.order")}: {orderHref ? <Link href={orderHref} className="underline">{h.orderRef ?? h.orderId}</Link> : (h.orderRef ?? h.orderId)}
          </span>
          <span>{t("bo.compliance.created")}: {when(h.createdAt)}</span>
          {h.resolvedAt && <span>{t("bo.compliance.resolvedAt")}: {when(h.resolvedAt)}{h.resolvedBy ? ` (${t("bo.compliance.resolvedBy")} ${h.resolvedBy})` : ""}</span>}
        </div>
        {h.resolutionNote && <p className="text-xs" dir="auto">{t("bo.compliance.resolution")}: {h.resolutionNote}</p>}
        {canResolve && h.status === "open" && (["cleared", "confirmed"] as const).map((d) => (
          <ActionForm key={d} action={resolveHit} submit={t(d === "cleared" ? "bo.compliance.markCleared" : "bo.compliance.markConfirmed")} variant={d === "confirmed" ? "destructive" : "outline"}>
            <input type="hidden" name="id" value={h.id} />
            <input type="hidden" name="decision" value={d} />
            <input type="hidden" name="idempotencyKey" value={randomUUID()} />
            <Input name="note" required minLength={3} maxLength={1000} placeholder={t("bo.compliance.note")} aria-label={t("bo.compliance.note")} />
          </ActionForm>
        ))}
      </CardContent>
    </Card>
  )
}
