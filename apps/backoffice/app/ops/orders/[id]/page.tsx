import { randomUUID } from "node:crypto"
import { notFound } from "next/navigation"
import { DELIVERY_TRANSITIONS, type OrderDto, type PaymentDto } from "@snapremote/schemas"
import { Badge, Card, CardContent, CardHeader, CardTitle, Input } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { ApiError, apiJson } from "../../../../lib/session"
import { money, when } from "../../../../lib/fmt"
import { ActionForm } from "../../../../components/action-form"
import { UploadForm } from "../../../../components/upload-form"
import { advanceDelivery, cancelOrder, claimDelivery, issueTracking, recordSubstitution, refundPayment, releaseDelivery } from "../../actions"

type Queue = { queue: { deliveryId: string; claimedBy: string | null; taskState: string | null }[] }
const CANCELLABLE = ["awaiting_payment", "paid", "in_progress"]

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireScope("orders:read")
  const { t, locale } = await getT()
  const { id } = await params
  let order: OrderDto
  try {
    order = await apiJson<OrderDto>("GET", `/v1/ops/orders/${id}`)
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound()
    throw e
  }
  const write = can(staff, "fulfillment:write")
  const claims = new Map<string, { claimedBy: string | null; taskState: string | null }>()
  if (can(staff, "fulfillment:read")) {
    const q = await apiJson<Queue>("GET", "/v1/fulfillment/queue?limit=100").catch(() => ({ queue: [] }))
    for (const r of q.queue) claims.set(r.deliveryId, r)
  }
  const payments = can(staff, "payments:read")
    ? (await apiJson<{ payments: PaymentDto[] }>("GET", `/v1/payments?orderId=${order.id}&limit=50`).catch(() => ({ payments: [] }))).payments
    : []
  const canRefund = can(staff, "payments:refund")
  const field = "rounded border border-line-200 bg-white px-2 py-1 text-sm"
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{order.ref}</h1>
        <Badge>{t(`bo.ops.order.${order.state}`)}</Badge>
        <span className="text-sm text-ink-600">{money(order.totalMinor, order.currency)} · {when(order.placedAt ?? order.createdAt)}</span>
      </div>
      {order.deliveries.map((d) => {
        const claim = claims.get(d.id)
        const mine = claim?.claimedBy === staff.id
        const next = DELIVERY_TRANSITIONS[d.state] as readonly string[]
        const base = (
          <>
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="deliveryId" value={d.id} />
          </>
        )
        return (
          <Card key={d.id} id={d.id} data-testid="delivery-card" data-delivery-ref={d.ref}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                {d.ref}
                <Badge data-testid="delivery-state">{t(`bo.ops.state.${d.state}`)}</Badge>
                {claim?.claimedBy && <span className="text-xs font-normal text-ink-600">{mine ? t("bo.ops.claimedByMe") : t("bo.ops.claimed")}</span>}
              </CardTitle>
              <p className="text-xs text-ink-600">{d.countryCode} · {t("bo.ops.deliveryDate")} {d.deliveryDate}{d.recipientName ? ` · ${d.recipientName}` : ""}</p>
              {d.giftMessage && <p className="text-sm italic">“{d.giftMessage}”</p>}
            </CardHeader>
            <CardContent className="space-y-4">
              <ul className="space-y-1 text-sm">
                {d.items.map((it) => (
                  <li key={it.id} className="space-y-1">
                    <div className="flex justify-between gap-2"><span>{it.qty} × {it.name[locale] ?? it.name.en ?? Object.values(it.name)[0]}</span><span>{money(it.lineTotalMinor, order.currency)}</span></div>
                    {it.substitutions.map((s) => <div key={s.id} className="ps-4 text-xs text-ink-600">{t("bo.ops.substitution")}: {s.state} ({money(s.diffMinor, order.currency)})</div>)}
                    {write && !["delivered", "cancelled"].includes(d.state) && (
                      <ActionForm action={recordSubstitution} submit={t("bo.ops.substitute")} className="ps-4 flex flex-wrap items-end gap-2">
                        <input type="hidden" name="orderId" value={order.id} />
                        <input type="hidden" name="itemId" value={it.id} />
                        <Input name="variantId" placeholder={t("bo.ops.variantId")} required className="h-8 w-72 max-w-full" />
                      </ActionForm>
                    )}
                  </li>
                ))}
              </ul>
              {d.pod && <p className="text-sm" data-testid="pod-attached">{t("bo.ops.podAttached")}{d.pod.recipientName ? ` · ${d.pod.recipientName}` : ""} · {when(d.pod.signedAt)}</p>}
              {write && (
                <div className="space-y-3 border-t border-line-200 pt-3">
                  <div className="flex flex-wrap gap-2">
                    <ActionForm action={claimDelivery} submit={t("bo.ops.claim")}>{base}</ActionForm>
                    <ActionForm action={releaseDelivery} submit={t("bo.ops.release")} variant="outline">{base}</ActionForm>
                    <ActionForm action={issueTracking} submit={t("bo.ops.trackingLink")} variant="outline">{base}</ActionForm>
                  </div>
                  {next.length > 0 && (
                    <ActionForm action={advanceDelivery} submit={t("bo.ops.advance")}>
                      {base}
                      <select name="to" className={field} aria-label={t("bo.ops.advanceTo")}>
                        {next.map((s) => <option key={s} value={s}>{t(`bo.ops.state.${s as keyof typeof DELIVERY_TRANSITIONS}`)}</option>)}
                      </select>
                      <Input name="note" placeholder={t("bo.ops.note")} maxLength={500} className="h-8 w-56 max-w-full" />
                    </ActionForm>
                  )}
                  {!d.pod && !["cancelled", "scheduled", "to_place"].includes(d.state) && (
                    <UploadForm submit={t("bo.ops.attachPod")}>
                      {base}
                      <input type="hidden" name="deliveryRef" value={d.ref} />
                      <input type="file" name="photo" accept="image/*" capture="environment" required aria-label={t("bo.ops.podPhoto")} className="max-w-full text-sm" />
                      <Input name="recipientName" placeholder={t("bo.ops.recipientName")} maxLength={200} className="h-8 w-48 max-w-full" />
                    </UploadForm>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )
      })}
      {payments.length > 0 && (
        <Card data-testid="payments">
          <CardHeader><CardTitle>{t("bo.ops.payments")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {payments.map((p) => (
              <div key={p.id} data-testid="payment-row" data-payment-id={p.id} className="space-y-2 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>{p.rail} · {money(p.amountMinor, p.currency)}</span>
                  <span data-testid="payment-refunded">{t("bo.ops.refunded")}: {money(p.refundedMinor, p.currency)} · {t("bo.ops.refundable")}: {money(p.refundableMinor, p.currency)}</span>
                </div>
                {canRefund && p.refundableMinor > 0 && (
                  <ActionForm action={refundPayment} submit={t("bo.ops.refund")} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="orderId" value={order.id} />
                    <input type="hidden" name="paymentId" value={p.id} />
                    <input type="hidden" name="currency" value={p.currency} />
                    <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                    <label className="grid gap-1 text-xs">{t("bo.ops.refundAmount")} ({p.currency})<Input name="amount" inputMode="decimal" placeholder="1.00" required pattern="\d+(\.\d+)?" className="h-8 w-28" /></label>
                    <label className="grid gap-1 text-xs">{t("bo.ops.refundReason")}<Input name="reason" required minLength={3} maxLength={500} className="h-8 w-64 max-w-full" /></label>
                    <label className="grid gap-1 text-xs">{t("bo.ops.refundDelivery")}
                      <select name="deliveryId" className={field}>
                        <option value="">{t("bo.ops.refundWholeOrder")}</option>
                        {order.deliveries.map((d) => <option key={d.id} value={d.id}>{d.ref}</option>)}
                      </select>
                    </label>
                  </ActionForm>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {can(staff, "orders:write") && CANCELLABLE.includes(order.state) && (
        <Card>
          <CardContent className="pt-4">
            <ActionForm action={cancelOrder} submit={t("bo.ops.cancelOrder")} variant="destructive" confirm={t("bo.ops.cancelConfirm")}>
              <input type="hidden" name="orderId" value={order.id} />
              <Input name="reason" placeholder={t("bo.ops.cancelReason")} required maxLength={300} className="h-8 w-72 max-w-full" />
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <section className="text-xs text-ink-600">
        <h2 className="mb-1 font-semibold">{t("bo.ops.events")}</h2>
        <ul>{order.events.map((e, i) => <li key={i}>{when(e.createdAt)} · {e.type}{e.toState ? ` → ${e.toState}` : ""}</li>)}</ul>
      </section>
    </div>
  )
}
