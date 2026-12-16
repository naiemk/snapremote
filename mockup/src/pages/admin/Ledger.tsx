import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PageHeader, Pill } from "@/components/commerce"
import { DataTable, usd } from "./_fin/ui"
import { accounts, journal, sources, type Entry } from "./_fin/data"

const sum = (e: Entry, k: "dr" | "cr") => e.lines.reduce((s, l) => s + (l[k] ?? 0), 0)

export default function Ledger() {
  const [src, setSrc] = useState("all")
  const [open, setOpen] = useState<Entry | null>(null)
  const rows = journal.filter((e) => src === "all" || e.source === src)
  const name = (c: string) => accounts.find((a) => a.code === c)?.name ?? c
  return (
    <div className="p-6">
      <PageHeader title="Ledger" description="Immutable double-entry journal. Corrections are reversals." actions={<Button variant="outline" onClick={() => toast("Manual entry form opened (requires Finance + approver)")}>Manual entry</Button>} />
      <Tabs defaultValue="journal">
        <TabsList><TabsTrigger value="journal">Journal</TabsTrigger><TabsTrigger value="coa">Chart of accounts</TabsTrigger></TabsList>
        <TabsContent value="journal">
          <div className="mb-3"><Select value={src} onValueChange={setSrc}><SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All sources</SelectItem>{sources.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
          <Card className="p-0">
            <DataTable rows={rows} onRow={setOpen} cols={[
              { head: "Entry", cell: (e) => e.id }, { head: "Date", cell: (e) => e.date }, { head: "Source", cell: (e) => <Pill tone="info">{e.source}</Pill> },
              { head: "Ref", cell: (e) => e.ref }, { head: "Memo", cell: (e) => e.memo },
              { head: "Debit", cell: (e) => <span className="tabular">{usd(sum(e, "dr"))}</span>, className: "text-right" },
              { head: "Credit", cell: (e) => <span className="tabular">{usd(sum(e, "cr"))}</span>, className: "text-right" },
              { head: "", cell: (e) => (Math.abs(sum(e, "dr") - sum(e, "cr")) < 0.005 ? <Pill tone="good">Balanced</Pill> : <Pill tone="bad">Off</Pill>) },
            ]} />
          </Card>
        </TabsContent>
        <TabsContent value="coa">
          <Card className="p-0">
            <DataTable rows={accounts} cols={[{ head: "Code", cell: (a) => <span className="tabular">{a.code}</span> }, { head: "Account", cell: (a) => a.name }, { head: "Type", cell: (a) => <Pill>{a.type}</Pill> }, { head: "Balance (USD)", cell: (a) => <span className="tabular">{usd(a.bal)}</span>, className: "text-right" }]} onRow={(a) => toast(`Drill-down: ${a.code} ${a.name}`)} />
          </Card>
        </TabsContent>
      </Tabs>
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-[480px] sm:max-w-[480px]">
          {open && <>
            <SheetHeader><SheetTitle>{open.id}</SheetTitle><SheetDescription>{open.memo} · {open.date} · {open.source}:{open.ref}</SheetDescription></SheetHeader>
            <div className="px-4">
              <DataTable rows={open.lines} cols={[{ head: "Account", cell: (l) => <span>{l.acct} {name(l.acct)}</span> }, { head: "Dr", cell: (l) => l.dr ? usd(l.dr) : "", className: "text-right tabular" }, { head: "Cr", cell: (l) => l.cr ? usd(l.cr) : "", className: "text-right tabular" }]} />
              <div className="mt-2 flex justify-between border-t border-line-200 pt-2 text-sm font-medium tabular"><span>Totals</span><span>{usd(sum(open, "dr"))} / {usd(sum(open, "cr"))}</span></div>
              <div className="mt-4 flex gap-2"><Button variant="outline" onClick={() => toast.success("Reversal entry drafted")}>Reverse entry</Button><Button variant="outline" onClick={() => toast("Opening source record")}>Open source</Button></div>
            </div>
          </>}
        </SheetContent>
      </Sheet>
    </div>
  )
}
