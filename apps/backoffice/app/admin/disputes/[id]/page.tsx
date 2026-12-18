import Link from "next/link"
import { randomUUID } from "node:crypto"
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { money, when } from "../../../../lib/fmt"
import { ActionForm } from "../../../../components/action-form"
import { UploadForm } from "../../../../components/upload-form"
import { acceptDispute, addNote, submitEvidence } from "../actions"
import type { DisputeRow } from "../page"

export const dynamic = "force-dynamic"

type Detail = {
  dispute: DisputeRow & { feeMinor: number; resolvedAt: string | null }
  evidence: { id: string; kind: string; mediaId: string | null; note: string | null; createdAt: string }[]
  pack: {
    orderTotalMinor: number | null
    payment: { providerPaymentId: string; amountMinor: number; currency: string; capturedAt: string | null } | null
    proofOfDelivery: { deliveryId: string; recipientName: string | null; signedAt: string | null; photoMediaId: string | null }[]
    giftMessages: string[]
  }
}
const KINDS = ["receipt", "pod_photo", "recipient_confirmation", "gift_message", "other"] as const

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireScope("disputes:read")
  const { id } = await params
  const { t } = await getT()
  const { dispute: d, evidence, pack } = await apiJson<Detail>("GET", `/v1/disputes/${encodeURIComponent(id)}`)
  const live = d.state === "open"
  const field = "block min-h-11 rounded border px-2"
  return (
    <div className="space-y-4">
      <Link href="/admin/disputes" className="text-sm text-brand-700 underline">{t("bo.disp.back")}</Link>
      <h1 className="text-xl font-semibold">{d.providerDisputeId} · {money(d.amountMinor, d.currency)} <Badge>{t(`bo.disp.state.${d.state}`)}</Badge></h1>
      <p className="text-sm text-ink-600">
        {d.reason ?? "-"} · {t("bo.disp.order")} {d.orderNumber ?? "-"} · {t("bo.disp.due")} {when(d.responseDueAt)} · {t("bo.disp.opened")} {when(d.openedAt)}
        {d.feeMinor > 0 ? ` · ${t("bo.disp.fee")} ${money(d.feeMinor, d.currency)}` : ""}
      </p>
      <Card>
        <CardHeader><CardTitle>{t("bo.disp.pack")}</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {pack.payment && <p>{t("bo.disp.payment")}: {pack.payment.providerPaymentId} · {money(pack.payment.amountMinor, pack.payment.currency)} · {when(pack.payment.capturedAt)}</p>}
          <h3 className="font-medium">{t("bo.disp.pod")}</h3>
          {pack.proofOfDelivery.length === 0 ? <p className="text-ink-600">-</p> : (
            <ul className="list-disc ps-5">{pack.proofOfDelivery.map((p) => <li key={p.deliveryId}>{p.recipientName ?? "-"} · {when(p.signedAt)}{p.photoMediaId ? " · photo" : ""}</li>)}</ul>
          )}
          {pack.giftMessages.length > 0 && (<><h3 className="font-medium">{t("bo.disp.gift")}</h3><ul className="list-disc ps-5">{pack.giftMessages.map((g, i) => <li key={i}>{g}</li>)}</ul></>)}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>{t("bo.disp.onFile")}</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {evidence.length === 0 ? <p className="text-ink-600">{t("bo.disp.noEvidence")}</p> : (
            <ul className="list-disc ps-5">{evidence.map((e) => <li key={e.id}>{t(`bo.disp.kind.${e.kind as (typeof KINDS)[number]}`)} · {when(e.createdAt)}{e.note ? ` · ${e.note}` : ""}{e.mediaId ? " · file" : ""}</li>)}</ul>
          )}
        </CardContent>
      </Card>
      {live && can(staff, "disputes:write") && (
        <Card>
          <CardHeader><CardTitle>{t("bo.disp.addEvidence")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <UploadForm submit={t("bo.disp.add")} action="/admin/disputes/upload">
              <input type="hidden" name="id" value={d.id} />
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
              <label className="text-sm">{t("bo.disp.kind")}<select name="kind" className={field}>{KINDS.map((k) => <option key={k} value={k}>{t(`bo.disp.kind.${k}`)}</option>)}</select></label>
              <input type="file" name="photo" required aria-label={t("bo.disp.file")} className="max-w-full text-sm" />
              <input name="note" placeholder={t("bo.disp.note")} maxLength={2000} className={field} />
            </UploadForm>
            <ActionForm action={addNote} submit={t("bo.disp.add")} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="id" value={d.id} />
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
              <label className="text-sm">{t("bo.disp.kind")}<select name="kind" className={field}>{KINDS.map((k) => <option key={k} value={k}>{t(`bo.disp.kind.${k}`)}</option>)}</select></label>
              <label className="text-sm">{t("bo.disp.note")}<input name="note" required maxLength={2000} className={field} /></label>
            </ActionForm>
            <ActionForm action={submitEvidence} submit={t("bo.disp.submit")}>
              <input type="hidden" name="id" value={d.id} />
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
            </ActionForm>
          </CardContent>
        </Card>
      )}
      {(d.state === "open" || d.state === "evidence_submitted") && can(staff, "disputes:decide") && (
        <ActionForm action={acceptDispute} submit={t("bo.disp.accept")}>
          <input type="hidden" name="id" value={d.id} />
          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
        </ActionForm>
      )}
    </div>
  )
}
