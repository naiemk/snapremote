import Link from "next/link"
import { randomUUID } from "node:crypto"
import { CARE_CATEGORIES, CARE_RESOLUTIONS, type CareMacro, type OpsCareIssue } from "@snapremote/schemas"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { money, when } from "../../../../lib/fmt"
import { ActionForm } from "../../../../components/action-form"
import { MacroReply } from "../../../../components/macro-reply"
import { replyIssue, resolveIssue, triageIssue } from "../actions"

const field = "min-h-11 w-full rounded border border-line-200 bg-white px-2 py-1 text-sm"

export default async function CareIssuePage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireScope("care:read")
  const { t } = await getT()
  const { id } = await params
  const issue = await apiJson<OpsCareIssue>("GET", `/v1/ops/care/issues/${encodeURIComponent(id)}`)
  const { macros } = await apiJson<{ macros: CareMacro[] }>("GET", "/v1/ops/care/macros")
  const writable = can(staff, "care:write")
  const resolved = issue.status === "resolved"
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <section className="space-y-3">
        <Link href="/ops/care" className="text-sm text-brand-600">&larr; {t("bo.care.title")}</Link>
        <h1 className="text-xl font-semibold">{issue.ref} <span className="text-sm font-normal text-ink-600">{t(`bo.care.status.${issue.status}`)} · {t(`bo.care.cat.${issue.category}`)}</span></h1>
        <ul className="space-y-2">
          {issue.messages.map((m) => (
            <li key={m.id} className={`rounded-lg border p-3 text-sm ${m.internal ? "border-amber-300 bg-amber-50" : m.authorKind === "staff" ? "border-brand-200 bg-brand-50" : "border-line-200 bg-white"}`}>
              <div className="mb-1 text-xs text-ink-600">{m.internal ? t("bo.care.internalNote") : m.authorKind === "staff" ? t("bo.care.staff") : t("bo.care.buyer")} · {when(m.createdAt)}</div>
              <p className="whitespace-pre-wrap">{m.body}</p>
              {m.attachments.length > 0 && (
                <p className="mt-1 text-xs">{t("bo.care.evidence")}: {m.attachments.map((u, n) => <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="me-2 text-brand-600 underline">#{n + 1}</a>)}</p>
              )}
            </li>
          ))}
        </ul>
        {writable && !resolved && (
          <div className="space-y-2 rounded-lg border border-line-200 bg-white p-3">
            <h2 className="font-medium">{t("bo.care.reply")}</h2>
            <MacroReply action={replyIssue} issueId={issue.id} idempotencyKey={randomUUID()} macros={macros} labels={{ macro: t("bo.care.macro"), placeholder: t("bo.care.replyPlaceholder"), internal: t("bo.care.internal"), send: t("bo.care.send") }} />
          </div>
        )}
      </section>
      <aside className="space-y-3 text-sm">
        <div className="rounded-lg border border-line-200 bg-white p-3">
          <h2 className="mb-1 font-medium">{t("bo.care.context")}</h2>
          <p>{t("bo.care.buyer")}: <Link className="text-brand-600" href={`/ops/customers/${issue.buyer.id}`}>{issue.buyer.name ?? issue.buyer.email}</Link></p>
          <p>{issue.buyer.email}</p>
          <p>{t("bo.care.order")}: <Link className="text-brand-600" href={`/ops/orders/${issue.order.id}`}>{issue.order.ref}</Link> · {money(issue.order.totalMinor, issue.order.currency)}</p>
          {issue.deliveryRef && <p>{t("bo.care.delivery")}: {issue.deliveryRef}</p>}
          {issue.item && <p>{t("bo.care.line")}: {issue.item.name.en ?? Object.values(issue.item.name)[0]} x{issue.item.qty} · {money(issue.item.lineTotalMinor, issue.order.currency)}</p>}
          <p>{t("bo.care.refundable")}: {money(issue.order.refundableMinor, issue.order.currency)}</p>
          {issue.proofOfDelivery && <p>{t("bo.care.pod")}: {issue.proofOfDelivery.recipientName ?? "-"} · {when(issue.proofOfDelivery.signedAt)}</p>}
        </div>
        {resolved && (
          <div className="rounded-lg border border-line-200 bg-white p-3">
            <h2 className="font-medium">{t("bo.care.resolvedAs")}: {t(`bo.care.resolution.${issue.resolution ?? "other"}`)}</h2>
            <p>{issue.resolutionNote}</p>
          </div>
        )}
        {writable && !resolved && (
          <>
            <div className="rounded-lg border border-line-200 bg-white p-3">
              <h2 className="mb-2 font-medium">{t("bo.care.triage")}</h2>
              <ActionForm action={triageIssue} submit={t("bo.care.save")} className="grid gap-2">
                <input type="hidden" name="id" value={issue.id} />
                <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                <select name="status" defaultValue={issue.status} className={field} aria-label={t("bo.care.setStatus")}>
                  <option value="open">{t("bo.care.status.open")}</option>
                  <option value="in_progress">{t("bo.care.status.in_progress")}</option>
                </select>
                <select name="category" defaultValue={issue.category} className={field} aria-label={t("bo.care.category")}>
                  {CARE_CATEGORIES.map((c) => <option key={c} value={c}>{t(`bo.care.cat.${c}`)}</option>)}
                </select>
              </ActionForm>
            </div>
            {can(staff, "care:refund") && (
              <div className="rounded-lg border border-line-200 bg-white p-3">
                <h2 className="mb-2 font-medium">{t("bo.care.resolve")}</h2>
                <ActionForm action={resolveIssue} submit={t("bo.care.resolveBtn")} className="grid gap-2" confirm={t("bo.care.resolveConfirm")}>
                  <input type="hidden" name="id" value={issue.id} />
                  <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                  <select name="resolution" defaultValue="refund" className={field} aria-label={t("bo.care.resolution")}>
                    {CARE_RESOLUTIONS.map((r) => <option key={r} value={r}>{t(`bo.care.resolution.${r}`)}</option>)}
                  </select>
                  <input name="amount" inputMode="decimal" placeholder={`${t("bo.care.amount")} (${issue.order.currency})`} className={field} />
                  <input name="note" required minLength={3} placeholder={t("bo.care.note")} className={field} />
                  <textarea name="buyerMessage" rows={2} placeholder={t("bo.care.buyerMessage")} className="w-full rounded border border-line-200 bg-white p-2 text-sm" />
                </ActionForm>
              </div>
            )}
          </>
        )}
      </aside>
    </div>
  )
}
