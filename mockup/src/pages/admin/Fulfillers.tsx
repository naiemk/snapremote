import { useState } from "react"
import { toast } from "sonner"
import { UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PageHeader, Pill } from "@/components/commerce"
import { fmtIrr, fulfillers } from "@/data/mock"
import { KV } from "./_ops/shared"

export default function Fulfillers() {
  const [top, setTop] = useState<(typeof fulfillers)[number] | null>(null)
  const [req, setReq] = useState<Record<string, boolean>>({})
  const [onb, setOnb] = useState(false)
  const [approver, setApprover] = useState("")
  return (
    <div className="p-6">
      <PageHeader title="Fulfillers & floats" description="IRR float held in Iran by staff and partners" actions={<Button onClick={() => setOnb(true)}><UserPlus /> Onboard partner</Button>} />
      <div className="grid gap-4 md:grid-cols-3">
        {fulfillers.map((f) => (
          <Card key={f.id} className="gap-2 p-4">
            <div className="flex items-center justify-between"><div className="font-semibold">{f.name}</div><Pill tone={f.kind === "Partner" ? "info" : "neutral"}>{f.kind}</Pill></div>
            <div className="text-xs text-ink-400">{f.areas.join(", ")} · {f.online ? "online" : "offline"}</div>
            <div className="text-2xl font-semibold tabular">{fmtIrr(f.float)}</div>
            <KV k="Days of cover" v={<Pill tone={f.daysCover < 2 ? "bad" : f.daysCover < 3.5 ? "warn" : "good"}>{f.daysCover} d</Pill>} />
            <KV k="Tasks today" v={f.today} />
            <KV k="Unreceipted" v={f.unreceipted ? <Pill tone="warn">{f.unreceipted}</Pill> : 0} />
            {req[f.id] ? <Pill tone="warn">Top-up pending 2nd approver</Pill> : <Button variant="outline" size="sm" onClick={() => setTop(f)}>Request top-up</Button>}
          </Card>
        ))}
      </div>
      <Dialog open={!!top} onOpenChange={(o) => !o && setTop(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Top-up request: {top?.name}</DialogTitle><DialogDescription>Requires a second approver (four-eyes).</DialogDescription></DialogHeader>
          <Input defaultValue="120,000,000" />
          <Select value={approver} onValueChange={setApprover}><SelectTrigger><SelectValue placeholder="Second approver" /></SelectTrigger>
            <SelectContent><SelectItem value="a">Maryam (CFO)</SelectItem><SelectItem value="b">Omid (Founder)</SelectItem></SelectContent></Select>
          <DialogFooter><Button disabled={!approver} onClick={() => { setReq({ ...req, [top!.id]: true }); setTop(null); toast.success("Request sent for approval") }}>Submit request</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={onb} onOpenChange={setOnb}>
        <DialogContent>
          <DialogHeader><DialogTitle>Onboard partner</DialogTitle><DialogDescription>Partner gets a fulfiller login and an initial float.</DialogDescription></DialogHeader>
          <Input placeholder="Partner name" /><Input placeholder="Phone" /><Input placeholder="Areas covered" /><Input placeholder="Initial float (IRR)" />
          <DialogFooter><Button onClick={() => { setOnb(false); toast.success("Invite sent") }}>Send invite</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
