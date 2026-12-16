import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Pill } from "@/components/commerce"
import { fmtIrr, fulfillers } from "@/data/mock"

const receipts = [
  { id: "SR-10479", amt: 71_200_000, ok: true },
  { id: "SR-10478", amt: 33_900_000, ok: false },
  { id: "SR-10474", amt: 55_400_000, ok: true },
  { id: "SR-10470", amt: 20_100_000, ok: false },
]
export default function Float() {
  const f = fulfillers[0]
  const [asked, setAsked] = useState(false)
  return (
    <div className="space-y-4">
      <Card className="gap-1 p-4">
        <div className="text-xs text-ink-600">Float balance</div>
        <div className="text-2xl font-semibold tabular">{fmtIrr(f.float)}</div>
        <div className="text-sm">Days of cover <Pill tone="good">{f.daysCover} d</Pill></div>
        <Button size="lg" className="mt-2 h-12" disabled={asked} onClick={() => { setAsked(true); toast.success("Top-up requested") }}>{asked ? "Top-up requested" : "Request top-up"}</Button>
      </Card>
      <h2 className="font-semibold">Receipts</h2>
      {receipts.map((r) => (
        <Card key={r.id} className="flex-row items-center justify-between p-3">
          <div><div className="text-sm font-medium tabular">{r.id}</div><div className="text-xs text-ink-600 tabular">{fmtIrr(r.amt)}</div></div>
          {r.ok ? <Pill tone="good">Reconciled</Pill> : <Pill tone="warn">Pending</Pill>}
        </Card>
      ))}
    </div>
  )
}
