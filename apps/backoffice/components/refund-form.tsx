"use client"
import { useActionState } from "react"
import { Button, Input } from "@snapremote/ui"

export type RefundResult = {
  error?: string
  message?: string
  outcome?: "succeeded" | "pending" | "failed" | "conflict"
  /** Submitted values, kept so an error does not wipe the form. */
  values?: { amount: string; reason: string; deliveryId: string }
  /** Idempotency key for the next submit: same until the outcome is known, fresh after a terminal result. */
  key?: string
} | null

type Labels = { amount: string; reason: string; delivery: string; wholeOrder: string; submit: string }

/** Refund form. The idempotency key is fixed at render (hidden field), so a double-submit replays the same refund. */
export function RefundForm({
  action, orderId, paymentId, currency, deliveries, initialKey, labels,
}: {
  action: (prev: RefundResult, fd: FormData) => Promise<RefundResult>
  orderId: string
  paymentId: string
  currency: string
  deliveries: { id: string; ref: string }[]
  initialKey: string
  labels: Labels
}) {
  const [s, act, pending] = useActionState(action, null)
  const field = "rounded border border-line-200 bg-white px-2 py-1 text-sm"
  // Remount inputs when the key rotates (success clears the form); keep values after errors and pending.
  const v = s?.values
  return (
    <form action={act} key={s?.key ?? initialKey} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <input type="hidden" name="idempotencyKey" value={s?.key ?? initialKey} />
      <label className="grid gap-1 text-xs">{labels.amount} ({currency})<Input name="amount" inputMode="decimal" placeholder="1.00" required pattern="\d+(\.\d+)?" defaultValue={s?.outcome === "succeeded" ? "" : v?.amount} className="h-8 w-28" /></label>
      <label className="grid gap-1 text-xs">{labels.reason}<Input name="reason" required minLength={3} maxLength={500} defaultValue={s?.outcome === "succeeded" ? "" : v?.reason} className="h-8 w-64 max-w-full" /></label>
      <label className="grid gap-1 text-xs">{labels.delivery}
        <select name="deliveryId" defaultValue={s?.outcome === "succeeded" ? "" : v?.deliveryId ?? ""} className={field}>
          <option value="">{labels.wholeOrder}</option>
          {deliveries.map((d) => <option key={d.id} value={d.id}>{d.ref}</option>)}
        </select>
      </label>
      <Button type="submit" size="sm" disabled={pending}>{labels.submit}</Button>
      {s?.error && <p role="alert" className="basis-full text-sm text-red-600">{s.error}</p>}
      {s?.message && <p role="status" data-outcome={s.outcome} className="basis-full text-sm text-green-700">{s.message}</p>}
    </form>
  )
}
