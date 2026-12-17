import { useState } from "react"
import { toast } from "sonner"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { PageHeader, Pill } from "@/components/commerce"
import { fmtUsd0, vendors } from "@/data/mock"
import { DataTable, type Col } from "./_ops/DataTable"
import { KV } from "./_ops/shared"

type V = (typeof vendors)[number]
export default function Vendors() {
  const [sel, setSel] = useState<V | null>(null)
  const [adding, setAdding] = useState(false)
  const cols: Col<V>[] = [
    { key: "n", header: "Vendor", cell: (v) => <span className="font-medium">{v.name}</span>, sort: (v) => v.name },
    { key: "t", header: "Type", cell: (v) => v.type },
    { key: "a", header: "Areas", cell: (v) => v.areas.join(", ") },
    { key: "c", header: "Channel", cell: (v) => v.channel },
    { key: "f", header: "Fee", cell: (v) => fmtUsd0(v.fee), className: "tabular" },
    { key: "r", header: "Reliability", cell: (v) => <Pill tone={v.reliability >= 92 ? "good" : v.reliability >= 85 ? "warn" : "bad"}>{v.reliability}%</Pill>, sort: (v) => v.reliability },
  ]
  return (
    <div className="p-6">
      <PageHeader title="Vendor directory" actions={<Button onClick={() => setAdding(true)}><Plus /> Add vendor</Button>} />
      <DataTable rows={vendors} cols={cols} rowId={(v) => v.id} searchText={(v) => `${v.name} ${v.type} ${v.areas.join(" ")}`}
        chips={[{ label: "Hypermarket", test: (v) => v.type === "Hypermarket" }, { label: "App", test: (v) => v.type === "Grocery app" }, { label: "Local", test: (v) => ["Local store", "Butcher"].includes(v.type) }]}
        onRowClick={setSel} />
      <Sheet open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <SheetContent className="space-y-3 p-5">
          <SheetHeader className="p-0"><SheetTitle>{sel?.name}</SheetTitle><SheetDescription>{sel?.type}</SheetDescription></SheetHeader>
          {sel && (<>
            <KV k="Areas" v={sel.areas.join(", ")} /><KV k="Channel" v={sel.channel} /><KV k="Fee" v={fmtUsd0(sel.fee)} />
            <KV k="Reliability" v={`${sel.reliability}%`} /><KV k="Orders placed" v={sel.placed} /><KV k="Avg placement" v={`${sel.avgPlaceMins} min`} />
            <Textarea defaultValue="Closes 21:00. Ask for Mr. Karimi for large orders. Accepts Telegram voice notes." />
            <div className="flex gap-2"><Button onClick={() => { toast.success("Vendor saved"); setSel(null) }}>Save</Button><Button variant="outline" onClick={() => { toast("Vendor paused"); setSel(null) }}>Pause vendor</Button></div>
          </>)}
        </SheetContent>
      </Sheet>
      <Sheet open={adding} onOpenChange={setAdding}>
        <SheetContent className="space-y-3 p-5">
          <SheetHeader className="p-0"><SheetTitle>Add vendor</SheetTitle></SheetHeader>
          <Input placeholder="Name" /><Input placeholder="Type (hypermarket, app, butcher…)" /><Input placeholder="Areas" /><Input placeholder="Channel" /><Input placeholder="Fee (USD)" />
          <Button onClick={() => { toast.success("Vendor added"); setAdding(false) }}>Add vendor</Button>
        </SheetContent>
      </Sheet>
    </div>
  )
}
