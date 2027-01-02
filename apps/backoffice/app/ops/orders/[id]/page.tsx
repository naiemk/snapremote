import { randomUUID } from "node:crypto"
import { notFound } from "next/navigation"
import { DELIVERY_TRANSITIONS, type OrderDto, type PaymentDto, type RefundDto } from "@snapremote/schemas"
import { Badge, Card, CardContent, CardHeader, CardTitle, Input } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { ApiError, apiJson } from "../../../../lib/session"
import { money } from "../../../../lib/fmt"
import { ActionForm } from "../../../../components/action-form"
import { RefundForm } from "../../../../components/refund-form"
import { UploadForm } from "../../../../components/upload-form"
import { advanceDelivery, cancelOrder, claimDelivery, issueTracking, placeWithVendor, recordSubstitution, refundPayment, releaseDelivery } from "../../actions"

type Queue = { queue: { deliveryId: string; claimedBy: string | null; taskState: string | null }[] }
const CANCELLABLE = ["awaiting_payment", "paid", "in_progress"]

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireScope("orders:read")
  const { t, locale, when } = await getT()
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
  let payments: (PaymentDto & { refunds: RefundDto[] })[] = []
  let paymentsError = false
  const canRefund = can(staff, "payments:refund")
  if (can(staff, "payments:read")) {
    try {
      const list = await apiJson<{ payments: PaymentDto[] }>("GET", `/v1/payments?orderId=${order.id}&limit=50`)
      payments = await Promise.all(list.payments.map(async (p) => ({ ...p, refunds: (await apiJson<{ refunds: RefundDto[] }>("GET", `/v1/payments/${p.id}`)).refunds })))
    } catch {
      paymentsError = true
    }
  }
  type Placement = [{ suggestions: { id: string; name: string; score: number }[] }, { text: string }]
  const placements = new Map<string, Placement>()
  if (write && can(staff, "vendors:read")) {
    await Promise.all(order.deliveries.filter((d) => d.state === "to_place" && claims.get(d.id)?.claimedBy === staff.id).map(async (d) => {
      placements.set(d.id, await Promise.all([
        apiJson<Placement[0]>("GET", `/v1/fulfillment/deliveries/${d.id}/suggested-vendors`).catch(() => ({ suggestions: [] })),
        apiJson<Placement[1]>("GET", `/v1/fulfillment/deliveries/${d.id}/vendor-message`).catch(() => ({ text: "" })),
      ]))
    }))
  }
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
        const placement = placements.get(d.id) ?? null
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
                {d.addressConfirmedAt && <Badge data-testid="address-confirmed">{t("bo.ops.confirmedByRecipient")}</Badge>}
                {d.addressChangedAfterOrder && <Badge data-testid="address-changed" className="bg-amber-100 text-amber-900">{t("bo.ops.addressChangedAfterOrder")}</Badge>}
                {claim?.claimedBy && <span className="text-xs font-normal text-ink-600">{mine ? t("bo.ops.claimedByMe") : t("bo.ops.claimed")}</span>}
              </CardTitle>
              <p className="text-xs text-ink-600">{d.countryCode} · {d.asap && <Badge data-testid="asap-badge" className="bg-amber-100 text-amber-900">{t("bo.ops.asap")}</Badge>} {t("bo.ops.deliveryDate")} {d.deliveryDate}{d.recipientName ? ` · ${d.recipientName}` : ""}</p>
              {d.giftMessage && <p className="whitespace-pre-wrap text-sm italic" dir="auto" data-testid="gift-message">“{d.giftMessage}”</p>}
              {d.giftCard && <p className="text-xs" data-testid="gift-card">{t("bo.ops.giftCard", { card: d.giftCard })}</p>}
              {d.hidePrices && <p className="text-xs font-medium" data-testid="gift-hide-prices">{t("bo.ops.hidePrices")}</p>}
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
                  {placement && (
                    <div className="space-y-2" data-testid="placement-panel">
                      <h3 className="text-sm font-medium">{t("bo.ops.placement")}</h3>
                      {placement[0].suggestions.length === 0 ? <p className="text-xs text-ink-600">{t("bo.ops.noVendors")}</p> : (
                        <ActionForm action={placeWithVendor} submit={t("bo.ops.placeWithVendor")}>
                          {base}
                          <select name="vendorId" required aria-label={t("bo.ops.suggestedVendors")} className={field}>
                            {placement[0].suggestions.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.score})</option>)}
                          </select>
                          <Input name="vendorRef" placeholder={t("bo.ops.vendorRef")} maxLength={200} className="h-8 w-48 max-w-full" />
                        </ActionForm>
                      )}
                      {placement[1].text && (
                        <label className="block text-xs">{t("bo.ops.vendorMessage")}
                          <textarea readOnly dir="rtl" rows={8} value={placement[1].text} data-testid="vendor-message" className={`${field} mt-1 w-full`} />
                        </label>
                      )}
                    </div>
                  )}
                  {d.state === "placed_with_vendor" && (
                    <UploadForm submit={t("bo.ops.receiptCapture")} action="/upload/receipt">
                      {base}
                      <input type="hidden" name="deliveryRef" value={d.ref} />
                      <input type="file" name="photo" accept="image/*" capture="environment" required aria-label={t("bo.ops.receiptPhoto")} className="max-w-full text-sm" />
                      <textarea name="lines" required rows={3} placeholder={t("bo.ops.receiptLines")} aria-label={t("bo.ops.receiptLines")} className={`${field} w-full`} />
                      <Input name="vendorFeeIrrMinor" type="number" min={0} defaultValue={0} aria-label={t("bo.ops.receiptFee")} placeholder={t("bo.ops.receiptFee")} className="h-8 w-48" />
                      <Input name="fxIrrPerMajor" type="number" min={1} required aria-label={t("bo.ops.receiptFx")} placeholder={t("bo.ops.receiptFx")} className="h-8 w-48" />
                    </UploadForm>
                  )}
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
      {paymentsError && <p role="alert" data-testid="payments-error" className="text-sm text-red-600">{t("bo.ops.paymentsError")}</p>}
      {payments.length > 0 && (
        <Card data-testid="payments">
          <CardHeader><CardTitle>{t("bo.ops.payments")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {payments.map((p) => (
              <div key={p.id} data-testid="payment-row" data-payment-id={p.id} data-currency={p.currency} className="space-y-2 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>{p.rail} · {money(p.amountMinor, p.currency)}</span>
                  <span data-testid="payment-refunded">{t("bo.ops.refunded")}: {money(p.refundedMinor, p.currency)} · {t("bo.ops.refundable")}: {money(p.refundableMinor, p.currency)}</span>
                </div>
                {p.refunds.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold">{t("bo.ops.refundsHistory")}</h3>
                    <ul className="text-xs text-ink-600">
                      {p.refunds.map((r) => (
                        <li key={r.id} data-testid="refund-row" data-refund-id={r.id} data-state={r.state}>
                          {when(r.createdAt)} · {money(r.amountMinor, r.currency)} · {t(`bo.ops.refundState.${r.state}`)} · {r.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {canRefund && p.refundableMinor > 0 && (
                  <RefundForm
                    action={refundPayment}
                    orderId={order.id}
                    paymentId={p.id}
                    currency={p.currency}
                    deliveries={order.deliveries.map((d) => ({ id: d.id, ref: d.ref }))}
                    initialKey={randomUUID()}
                    labels={{ amount: t("bo.ops.refundAmount"), reason: t("bo.ops.refundReason"), delivery: t("bo.ops.refundDelivery"), wholeOrder: t("bo.ops.refundWholeOrder"), submit: t("bo.ops.refund") }}
                  />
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
