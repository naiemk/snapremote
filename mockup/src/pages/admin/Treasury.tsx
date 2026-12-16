import { useState } from "react"
import { toast } from "sonner"
import { ArrowRightLeft, Copy } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { fx } from "@/data/mock"
import { PageHeader, Pill } from "@/components/commerce"
import { DataTable, Field, usd } from "./_fin/ui"
import { accounts } from "./_fin/data"

const payouts = [
  { d: "17 Dec", amt: 6240, st: "Scheduled" }, { d: "16 Dec", amt: 3880, st: "In transit" }, { d: "15 Dec", amt: 4120, st: "Paid" }, { d: "14 Dec", amt: 3560, st: "Paid" },
]
type Top = { id: string; who: string; irr: number; usd: number; rate: number; stage: 0 | 1 | 2 }
const stages = ["Requested", "Second approver", "Sent"]

export default function Treasury() {
  const [tops, setTops] = useState<Top[]>([
    { id: "FT-0113", who: "Leila H.", irr: 120_000_000, usd: 115.1, rate: fx.pricingRate, stage: 0 },
    { id: "FT-0112", who: "Reza M.", irr: 100_000_000, usd: 96.2, rate: 1_040_000, stage: 1 },
    { id: "FT-0111", who: "Karaj Express", irr: 200_000_000, usd: 193.1, rate: 1_035_800, stage: 2 },
  ])
  const [dlg, setDlg] = useState(false)
  const [topDlg, setTopDlg] = useState(false)
  const adv = (id: string) => { setTops((t) => t.map((x) => (x.id === id ? { ...x, stage: Math.min(2, x.stage + 1) as Top["stage"] } : x))); toast.success("Advanced") }
  const bal = ["1000", "1005", "1006", "1010", "1100", "1300"].map((c) => accounts.find((a) => a.code === c)!)
  return (
    <div className="p-6">
      <PageHeader title="Treasury" description="Balances, payouts, floats, crypto wallet" actions={<>
        <Button variant="outline" onClick={() => setTopDlg(true)}>Request float top-up</Button>
        <Button className="bg-brand-600 hover:bg-brand-700" onClick={() => setDlg(true)}><ArrowRightLeft className="size-4" /> Transfer</Button></>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {bal.map((a) => <Card key={a.code} className="gap-0.5 p-4"><div className="text-xs text-ink-600">{a.code} {a.name.split(":").pop()}</div><div className="text-lg font-semibold tabular">{usd(a.bal)}</div></Card>)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-0"><h3 className="p-4 pb-1 font-semibold">Stripe payouts (daily)</h3>
          <DataTable rows={payouts} cols={[{ head: "Date", cell: (p) => p.d }, { head: "Amount", cell: (p) => <span className="tabular">{usd(p.amt)}</span>, className: "text-right" }, { head: "Status", cell: (p) => <Pill tone={p.st === "Paid" ? "good" : "info"}>{p.st}</Pill> }]} /></Card>
        <Card className="gap-3 p-4"><h3 className="font-semibold">Crypto wallet</h3>
          {[["USDC · Polygon", "11,200.00"], ["USDT · Tron", "6,120.50"], ["USDC · Base", "1,100.00"]].map(([n, v]) => <div key={n} className="flex justify-between text-sm"><span>{n}</span><span className="tabular">{v}</span></div>)}
          <div className="flex items-center gap-2 rounded-md bg-surface-100 p-2 text-xs"><code className="flex-1 truncate">0x7a3F...c91B</code><Button size="icon-xs" variant="ghost" onClick={() => toast("Address copied")}><Copy /></Button></div>
          <Button size="sm" variant="outline" onClick={() => toast.success("Sweep to bank queued")}>Sweep to bank</Button></Card>
      </div>
      <Card className="mt-4 p-0"><h3 className="p-4 pb-1 font-semibold">Float top-ups</h3>
        <DataTable rows={tops} cols={[
          { head: "ID", cell: (t) => t.id }, { head: "Fulfiller", cell: (t) => t.who },
          { head: "IRR", cell: (t) => <span className="tabular">{t.irr.toLocaleString("en-US")}</span>, className: "text-right" },
          { head: "USD", cell: (t) => <span className="tabular">{usd(t.usd)}</span>, className: "text-right" },
          { head: "FX rate", cell: (t) => <span className="tabular">{t.rate.toLocaleString("en-US")}</span>, className: "text-right" },
          { head: "Stage", cell: (t) => <Pill tone={t.stage === 2 ? "good" : "warn"}>{stages[t.stage]}</Pill> },
          { head: "", cell: (t) => t.stage < 2 && <Button size="xs" variant="outline" onClick={() => adv(t.id)}>{t.stage === 0 ? "Send for approval" : "Approve & mark sent"}</Button> },
        ]} /></Card>
      <Dialog open={dlg} onOpenChange={setDlg}><DialogContent>
        <DialogHeader><DialogTitle>Transfer funds</DialogTitle><DialogDescription>Posts an internal transfer entry. Over $5,000 needs a second approver.</DialogDescription></DialogHeader>
        <Field label="From"><Select defaultValue="1000"><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{bal.slice(0, 4).map((a) => <SelectItem key={a.code} value={a.code}>{a.code} {a.name}</SelectItem>)}</SelectContent></Select></Field>
        <Field label="To"><Select defaultValue="1010"><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{bal.slice(0, 4).map((a) => <SelectItem key={a.code} value={a.code}>{a.code} {a.name}</SelectItem>)}</SelectContent></Select></Field>
        <Field label="Amount (USD)"><Input defaultValue="2,000.00" /></Field>
        <DialogFooter><Button variant="outline" onClick={() => setDlg(false)}>Cancel</Button><Button className="bg-brand-600" onClick={() => { setDlg(false); toast.success("Transfer submitted") }}>Submit</Button></DialogFooter>
      </DialogContent></Dialog>
      <Dialog open={topDlg} onOpenChange={setTopDlg}><DialogContent>
        <DialogHeader><DialogTitle>Request float top-up</DialogTitle><DialogDescription>Rate {fx.pricingRate.toLocaleString("en-US")} IRR/USD (exchanger quote)</DialogDescription></DialogHeader>
        <Field label="Fulfiller"><Select defaultValue="Leila H."><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["Reza M.", "Leila H.", "Karaj Express"].map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent></Select></Field>
        <Field label="Amount (IRR)" hint="= $96.00"><Input defaultValue="100,000,000" /></Field>
        <DialogFooter><Button className="bg-brand-600" onClick={() => { setTopDlg(false); setTops((t) => [{ id: "FT-0114", who: "Leila H.", irr: 100_000_000, usd: 96, rate: fx.pricingRate, stage: 0 }, ...t]); toast.success("Top-up requested") }}>Request</Button></DialogFooter>
      </DialogContent></Dialog>
    </div>
  )
}
