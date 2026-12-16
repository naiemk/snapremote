import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { PageHeader, Pill } from "@/components/commerce"
import { fmtUsd } from "@/data/mock"
import { DataTable, type Col } from "./_ops/DataTable"
import { customers } from "./_ops/shared"

type C = (typeof customers)[number]
const cols: Col<C>[] = [
  { key: "n", header: "Buyer", cell: (c) => <span className="font-medium">{c.name}</span>, sort: (c) => c.name },
  { key: "c", header: "Country", cell: (c) => c.country },
  { key: "r", header: "Recipients", cell: (c) => c.recipients, sort: (c) => c.recipients },
  { key: "l", header: "LTV", className: "tabular", cell: (c) => fmtUsd(c.ltv), sort: (c) => c.ltv },
  { key: "o", header: "Orders", cell: (c) => c.orders, sort: (c) => c.orders },
  { key: "k", header: "Risk", cell: (c) => <Pill tone={c.risk === "high" ? "bad" : c.risk === "med" ? "warn" : "good"}>{c.risk}</Pill> },
]
export default function Customers() {
  const nav = useNavigate()
  return (
    <div className="p-6">
      <PageHeader title="Customers" />
      <DataTable rows={customers} cols={cols} rowId={(c) => c.id} searchText={(c) => `${c.name} ${c.email}`}
        chips={[{ label: "High risk", test: (c) => c.risk === "high" }, { label: "VIP (LTV > $500)", test: (c) => c.ltv > 500 }, { label: "New", test: (c) => c.orders <= 1 }]}
        onRowClick={(c) => nav(`/admin/customers/${c.id}`)}
        bulk={(ids, clear) => <Button size="sm" variant="outline" onClick={() => { toast.success(`Tagged ${ids.length} customers`); clear() }}>Add tag</Button>} />
    </div>
  )
}
