import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Card } from "@/components/ui/card"
import { KPIStat, PageHeader, SlaTimer, StatusBadge } from "@/components/commerce"
import { fulfillers, orders, type Order } from "@/data/mock"
import { DataTable, type Col } from "./_ops/DataTable"

export default function Fulfillment() {
  const nav = useNavigate()
  const [board, setBoard] = useState(false)
  const [claimed, setClaimed] = useState<Record<string, string>>({})
  const queue = orders.filter((o) => ["paid", "arranging", "placed", "issue"].includes(o.status))
  const owner = (o: Order) => claimed[o.id] ?? o.fulfiller
  const unassigned = queue.filter((o) => !owner(o)).length
  const cols: Col<Order>[] = [
    { key: "id", header: "Order", cell: (o) => <span className="font-medium tabular">{o.id}</span>, sort: (o) => o.id },
    { key: "area", header: "Area", cell: (o) => o.city },
    { key: "day", header: "Day / window", cell: (o) => `${o.deliveryDay} · ${o.window}` },
    { key: "items", header: "Items", cell: (o) => o.items, sort: (o) => o.items },
    { key: "sla", header: "SLA", cell: (o) => (o.slaMins ? <SlaTimer mins={o.slaMins} /> : <span className="text-ink-400">in progress</span>), sort: (o) => o.slaMins ?? 9999 },
    { key: "st", header: "Status", cell: (o) => <StatusBadge status={o.status} /> },
    { key: "who", header: "Fulfiller", cell: (o) => owner(o) ?? <span className="text-pomegranate-600">Unassigned</span> },
    { key: "act", header: "", cell: (o) => (
      <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
        {!owner(o) && <Button size="sm" onClick={() => { setClaimed({ ...claimed, [o.id]: "Sara (me)" }); toast.success(`${o.id} claimed`) }}>Claim</Button>}
        <Button size="sm" variant="outline" onClick={() => nav(`/admin/fulfillment/${o.id}`)}>Open</Button>
      </div>
    ) },
  ]
  return (
    <div className="p-6">
      <PageHeader title="Fulfillment queue" description="Paid orders waiting to be placed, receipted and delivered"
        actions={<label className="flex items-center gap-2 text-sm">Per-fulfiller columns <Switch checked={board} onCheckedChange={setBoard} /></label>} />
      <div className="mb-4 grid grid-cols-3 gap-3"><KPIStat label="Unassigned" value={String(unassigned)} /><KPIStat label="In queue" value={String(queue.length)} /><KPIStat label="Awaiting receipt" value="3" /></div>
      {board ? (
        <div className="grid gap-3 md:grid-cols-4">
          {["Unassigned", ...fulfillers.map((f) => f.name)].map((col) => (
            <div key={col} className="space-y-2 rounded-xl bg-surface-100 p-2">
              <div className="px-1 text-sm font-semibold">{col}</div>
              {queue.filter((o) => (owner(o) ?? "Unassigned").startsWith(col.split(" ")[0]) || (col === "Unassigned" && !owner(o))).map((o) => (
                <Card key={o.id} className="cursor-pointer gap-1 p-3 text-sm" onClick={() => nav(`/admin/fulfillment/${o.id}`)}>
                  <div className="font-medium tabular">{o.id}</div><div className="text-xs text-ink-600">{o.city}</div>
                  {o.slaMins && <SlaTimer mins={o.slaMins} />}
                </Card>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <DataTable rows={queue} cols={cols} rowId={(o) => o.id} searchText={(o) => `${o.id} ${o.city}`}
          chips={[
            { label: "Unassigned", test: (o) => !owner(o) },
            { label: "Austin, TX", test: (o) => o.city.startsWith("Austin, TX") },
            { label: "Dallas, TX", test: (o) => o.city.startsWith("Dallas, TX") },
            { label: "Wed 17 Dec", test: (o) => o.deliveryDay.includes("17 Dec") },
          ]}
          onRowClick={(o) => nav(`/admin/fulfillment/${o.id}`)} />
      )}
    </div>
  )
}
