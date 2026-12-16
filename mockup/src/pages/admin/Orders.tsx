import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader, Pill, StatusBadge } from "@/components/commerce"
import { fmtUsd, fulfillers, orders, type Order } from "@/data/mock"
import { DataTable, type Col } from "./_ops/DataTable"

const cols: Col<Order>[] = [
  { key: "id", header: "Order", cell: (o) => <span className="font-medium tabular">{o.id}</span>, sort: (o) => o.id },
  { key: "date", header: "Date", cell: (o) => o.date },
  { key: "buyer", header: "Buyer", cell: (o) => `${o.country} ${o.buyer}`, sort: (o) => o.buyer },
  { key: "rec", header: "Recipient", cell: (o) => o.recipient },
  { key: "area", header: "Area", cell: (o) => o.city },
  { key: "day", header: "Delivery", cell: (o) => <span>{o.deliveryDay}<br /><span className="text-xs text-ink-400">{o.window}</span></span> },
  { key: "st", header: "Status", cell: (o) => <StatusBadge status={o.status} /> },
  { key: "rail", header: "Rail", cell: (o) => <Pill>{o.rail}</Pill> },
  { key: "tot", header: "Total", className: "text-end tabular", cell: (o) => fmtUsd(o.total), sort: (o) => o.total },
]

export default function Orders() {
  const nav = useNavigate()
  return (
    <div className="p-6">
      <PageHeader title="Orders" description="All paid orders across rails" actions={<Button variant="outline" onClick={() => toast.success("Export started: orders.csv")}><Download /> Export all</Button>} />
      <DataTable
        rows={orders} cols={cols} rowId={(o) => o.id}
        searchText={(o) => `${o.id} ${o.buyer} ${o.recipient} ${o.city}`}
        chips={[
          { label: "Needs action", test: (o) => o.status === "paid" || o.status === "issue" },
          { label: "In progress", test: (o) => ["arranging", "placed", "out_for_delivery"].includes(o.status) },
          { label: "Delivered", test: (o) => o.status === "delivered" },
          { label: "Crypto", test: (o) => o.rail === "crypto" },
        ]}
        onRowClick={(o) => nav(`/admin/orders/${o.id}`)}
        bulk={(ids, clear) => (
          <>
            {fulfillers.map((f) => (
              <Button key={f.id} size="sm" variant="outline" onClick={() => { toast.success(`${ids.length} order(s) assigned to ${f.name}`); clear() }}>Assign {f.name}</Button>
            ))}
            <Button size="sm" variant="outline" onClick={() => { toast.success(`Exported ${ids.length} order(s)`); clear() }}><Download /> Export</Button>
          </>
        )}
      />
    </div>
  )
}
