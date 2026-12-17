import { useState } from "react"
import { toast } from "sonner"
import { Camera, CheckCircle2, FileText, MessageSquare } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { MapPlaceholder, PageHeader, Pill } from "@/components/commerce"
import { DataTable, usd } from "./_fin/ui"

type D = { id: string; order: string; reason: string; amt: number; due: string; st: string }
const disputes: D[] = [
  { id: "dp_8821", order: "SR-10431", reason: "Product not received", amt: 69, due: "26 Dec", st: "Needs response" },
  { id: "dp_8790", order: "SR-10388", reason: "Fraudulent", amt: 149, due: "22 Dec", st: "Needs response" },
  { id: "dp_8744", order: "SR-10340", reason: "Not as described", amt: 39, due: "-", st: "Under review" },
  { id: "dp_8702", order: "SR-10301", reason: "Duplicate", amt: 59, due: "-", st: "Won" },
  { id: "dp_8650", order: "SR-10277", reason: "Product not received", amt: 109, due: "-", st: "Lost" },
]
const refunds = [
  { id: "re_551", order: "SR-10470", amt: 12.5, why: "Out of stock item", to: "Wallet", date: "16 Dec" },
  { id: "re_550", order: "SR-10455", amt: 69, why: "Cancelled before placement", to: "Card", date: "15 Dec" },
  { id: "re_548", order: "SR-10440", amt: 4.2, why: "Weight difference", to: "Wallet", date: "14 Dec" },
]
const tone = (s: string) => (s === "Won" ? "good" : s === "Lost" ? "bad" : s === "Needs response" ? "warn" : "info") as "good" | "bad" | "warn" | "info"

export default function Disputes() {
  const [open, setOpen] = useState<D | null>(null)
  const [rows, setRows] = useState(disputes)
  const [inc, setInc] = useState({ pod: true, receipt: true, track: true, comms: false })
  return (
    <div className="p-6">
      <PageHeader title="Disputes & refunds" description="Chargeback rate 0.42% · 2 need a response" actions={<Button variant="outline" onClick={() => toast("Exported disputes.csv")}>Export</Button>} />
      <Tabs defaultValue="disputes">
        <TabsList><TabsTrigger value="disputes">Disputes</TabsTrigger><TabsTrigger value="refunds">Refunds</TabsTrigger></TabsList>
        <TabsContent value="disputes"><Card className="p-0">
          <DataTable rows={rows} onRow={setOpen} cols={[
            { head: "Dispute", cell: (d) => d.id }, { head: "Order", cell: (d) => d.order }, { head: "Reason", cell: (d) => d.reason },
            { head: "Amount", cell: (d) => <span className="tabular">{usd(d.amt)}</span>, className: "text-right" },
            { head: "Evidence due", cell: (d) => d.due }, { head: "Status", cell: (d) => <Pill tone={tone(d.st)}>{d.st}</Pill> },
          ]} /></Card></TabsContent>
        <TabsContent value="refunds"><Card className="p-0">
          <DataTable rows={refunds} cols={[{ head: "Refund", cell: (r) => r.id }, { head: "Order", cell: (r) => r.order }, { head: "Reason", cell: (r) => r.why }, { head: "To", cell: (r) => <Pill>{r.to}</Pill> }, { head: "Amount", cell: (r) => <span className="tabular">{usd(r.amt)}</span>, className: "text-right" }, { head: "Date", cell: (r) => r.date }]} />
        </Card></TabsContent>
      </Tabs>
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-[520px] overflow-y-auto sm:max-w-[520px]">
          {open && <>
            <SheetHeader><SheetTitle>{open.id} · {usd(open.amt)}</SheetTitle><SheetDescription>{open.reason} · order {open.order} · evidence due {open.due}</SheetDescription></SheetHeader>
            <div className="space-y-4 px-4 pb-4">
              <h4 className="text-sm font-semibold">Evidence pack</h4>
              {([["pod", "Proof of delivery photo", Camera], ["receipt", "Vendor receipt ($53.80)", FileText], ["track", "Tracking timeline", CheckCircle2], ["comms", "Customer communications", MessageSquare]] as const).map(([k, l, Icon]) => (
                <label key={k} className="flex items-center gap-3 rounded-lg border border-line-200 p-3 text-sm">
                  <Checkbox checked={inc[k]} onCheckedChange={(v) => setInc({ ...inc, [k]: !!v })} /><Icon className="size-4 text-ink-600" />{l}
                </label>
              ))}
              <MapPlaceholder className="h-24" label="POD photo · 15 Dec 13:42 · Austin, TX" />
              <ol className="space-y-1 border-l-2 border-line-200 pl-3 text-xs text-ink-600">
                <li>14 Dec 10:02 Paid</li><li>14 Dec 11:20 Placed with vendor</li><li>15 Dec 13:40 Out for delivery</li><li>15 Dec 13:42 Delivered, photo + recipient code</li></ol>
              <Textarea defaultValue="Customer's recipient confirmed delivery with the one-time code. Photo and vendor receipt attached." rows={4} />
              <Button className="w-full bg-brand-600 hover:bg-brand-700" disabled={open.st !== "Needs response"} onClick={() => { setRows((r) => r.map((x) => (x.id === open.id ? { ...x, st: "Under review" } : x))); setOpen(null); toast.success("Evidence submitted to the processor") }}>Submit evidence</Button>
              <Button className="w-full" variant="outline" onClick={() => toast("Dispute accepted, funds released to customer")}>Accept dispute</Button>
            </div>
          </>}
        </SheetContent>
      </Sheet>
    </div>
  )
}
