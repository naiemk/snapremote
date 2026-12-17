import { useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { Power } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PageHeader, Pill } from "@/components/commerce"
import { DataTable, Field } from "./_fin/ui"

const areas = [["Downtown", "3.00", "14:00"], ["Zilker", "3.00", "14:00"], ["South Congress", "2.50", "13:00"], ["Uptown (Dallas, TX)", "3.50", "12:00"], ["Hyde Park", "3.00", "14:00"]]
const rails = [
  { id: "card", name: "Card processor", sub: "Primary · daily payouts · exposure limit $5,000", badge: <Pill tone="warn">TEST mode</Pill> },
  { id: "crypto", name: "Crypto", sub: "USDC Polygon, USDC Base, USDT Tron (fallback)", badge: <Pill tone="info">Live</Pill> },
  { id: "wallet", name: "Wallet credit", sub: "Customer balance, refunds and credits", badge: <Pill tone="info">Live</Pill> },
]

export default function Settings() {
  const [on, setOn] = useState<Record<string, boolean>>({ card: true, crypto: true, wallet: true })
  const [kill, setKill] = useState<string | null>(null)
  const [notif, setNotif] = useState({ slack: true, email: true, sms: false, pager: true })
  return (
    <div className="p-6">
      <PageHeader title="Settings" description="Payment rails, fees, cutoffs, legal gate" actions={<Button variant="outline" asChild><Link to="/admin/settings/staff">Staff & roles</Link></Button>} />
      <Card className="mb-4 gap-0 p-0">
        <h3 className="p-4 font-semibold">Payment rails</h3>
        {rails.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-3 border-t border-line-200 p-4">
            <div className="flex-1"><div className="flex items-center gap-2 font-medium">{r.name}{r.badge}{!on[r.id] && <Pill tone="bad">Killed</Pill>}</div><div className="text-xs text-ink-600">{r.sub}</div></div>
            {on[r.id]
              ? <Button size="sm" variant="outline" className="border-pomegranate-600 text-pomegranate-600" onClick={() => setKill(r.id)}><Power className="size-4" /> Kill switch</Button>
              : <Button size="sm" className="bg-brand-600" onClick={() => { setOn({ ...on, [r.id]: true }); toast.success(`${r.name} re-enabled`) }}>Re-enable</Button>}
          </div>))}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-0"><h3 className="p-4 pb-1 font-semibold">Delivery fees & cutoffs</h3>
          <DataTable rows={areas} cols={[{ head: "Area", cell: (a) => a[0] }, { head: "Delivery fee ($)", cell: (a) => <Input className="h-7 w-20 tabular" defaultValue={a[1]} /> }, { head: "Same-day cutoff", cell: (a) => <Input className="h-7 w-24" defaultValue={a[2]} /> }]} />
          <div className="flex items-end gap-3 border-t border-line-200 p-4"><Field label="Service fee %"><Input className="w-24" defaultValue="3.0" /></Field><Button variant="outline" onClick={() => toast.success("Fees saved")}>Save</Button></div></Card>
        <div className="space-y-4">
          <Card className="gap-2 p-4"><h3 className="font-semibold">Legal gate (pre-prod)</h3>
            {[["Sanctions counsel opinion", true], ["Processor approval for category", true], ["Terms & privacy reviewed", true], ["Licensed exchanger agreement", false]].map(([l, d]) => <div key={String(l)} className="flex justify-between text-sm"><span>{l}</span><Pill tone={d ? "good" : "warn"}>{d ? "Passed" : "Pending"}</Pill></div>)}
            <p className="text-xs text-ink-600">Live card payments stay disabled until all items pass.</p></Card>
          <Card className="gap-2 p-4"><h3 className="font-semibold">Notification channels</h3>
            {(["slack", "email", "sms", "pager"] as const).map((k) => <div key={k} className="flex items-center justify-between text-sm capitalize"><span>{k === "pager" ? "On-call pager (critical)" : k}</span><Switch checked={notif[k]} onCheckedChange={(v) => { setNotif({ ...notif, [k]: v }); toast(`${k} ${v ? "enabled" : "disabled"}`) }} /></div>)}</Card>
          <Card className="gap-1 p-4 text-sm"><h3 className="mb-1 font-semibold">Environment</h3>
            {[["Name", "srtest"], ["Payments", "Stripe test mode"], ["Region", "eu-west"], ["Build", "mockup 0.9.2"]].map(([k, v]) => <div key={k} className="flex justify-between"><span className="text-ink-600">{k}</span><span>{v}</span></div>)}</Card>
        </div>
      </div>
      <Dialog open={!!kill} onOpenChange={(o) => !o && setKill(null)}><DialogContent>
        <DialogHeader><DialogTitle>Kill {rails.find((r) => r.id === kill)?.name}?</DialogTitle><DialogDescription>New payments on this rail stop immediately. Orders in progress are not affected. This is logged and alerts the team.</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" onClick={() => setKill(null)}>Cancel</Button>
          <Button className="bg-pomegranate-600 hover:bg-pomegranate-600/90" onClick={() => { setOn({ ...on, [kill!]: false }); toast.error("Rail disabled"); setKill(null) }}>Disable rail</Button></DialogFooter>
      </DialogContent></Dialog>
    </div>
  )
}
