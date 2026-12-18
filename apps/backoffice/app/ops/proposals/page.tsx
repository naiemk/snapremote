import Link from "next/link"
import { randomUUID } from "node:crypto"
import { PROPOSAL_STATUSES, type Proposal } from "@snapremote/schemas"
import { money as toMoney, toDecimalString } from "@snapremote/money"
import { Input } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { when } from "../../../lib/fmt"
import { ActionForm } from "../../../components/action-form"
import { approveProposal, rejectProposal } from "./actions"

export const dynamic = "force-dynamic"

export default async function Proposals({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const staff = await requireScope("orders:read")
  const { t } = await getT()
  const sp = await searchParams
  const status = (PROPOSAL_STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : ""
  const qs = new URLSearchParams({ limit: "100" })
  if (status) qs.set("status", status)
  const { proposals } = await apiJson<{ proposals: Proposal[] }>("GET", `/v1/ops/proposals?${qs}`)
  const decide = can(staff, "proposals:decide")
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.proposals.title")}</h1>
      {!decide && <p className="text-xs text-ink-600">{t("bo.proposals.readonly")}</p>}
      <nav className="flex flex-wrap gap-2 text-sm">
        {[["", t("bo.proposals.filter.all")], ...PROPOSAL_STATUSES.map((x) => [x, t(`bo.proposals.status.${x}`)])].map(([v, l]) => (
          <Link key={v} href={v ? `/ops/proposals?status=${v}` : "/ops/proposals"} className={`min-h-11 rounded-full border px-3 py-2 ${status === v ? "border-brand-600 bg-brand-50" : "border-line-200 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      {proposals.length === 0 && <p className="text-sm text-ink-600" data-testid="proposals-empty">{t("bo.proposals.empty")}</p>}
      <ul className="space-y-2">
        {proposals.map((p) => (
          <li key={p.id} className="rounded-lg border border-line-200 bg-white p-3" data-testid="proposal-row">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium" data-testid="proposal-title">{t(p.kind === "credit" ? "bo.proposals.credit" : "bo.proposals.refund", { amount: toDecimalString(toMoney(p.payload.amountMinor, p.payload.currency)), currency: p.payload.currency })}</span>
              <span className="ms-auto text-xs">{t(`bo.proposals.status.${p.status}`)}</span>
            </div>
            <div className="text-sm">{p.payload.reason}</div>
            <div className="text-xs text-ink-600">
              <Link href={`/ops/orders/${p.payload.orderId}`} className="underline">{t("bo.proposals.order")}</Link> · {t("bo.proposals.by", { who: p.proposedByType })} · {when(p.createdAt)}
            </div>
            {decide && p.status === "pending" && (
              <div className="mt-2 flex flex-wrap gap-2">
                <ActionForm action={approveProposal} submit={t(p.kind === "credit" ? "bo.proposals.approveCredit" : "bo.proposals.approve")}>
                  <input type="hidden" name="id" value={p.id} />
                  <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                  <Input name="note" placeholder={t("bo.proposals.note")} maxLength={500} className="h-8 w-48 max-w-full" />
                </ActionForm>
                <ActionForm action={rejectProposal} submit={t("bo.proposals.reject")} variant="outline">
                  <input type="hidden" name="id" value={p.id} />
                  <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                </ActionForm>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
