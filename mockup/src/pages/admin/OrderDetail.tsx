import { useState } from "react"
import { Link, useNavigate, useParams } from "react-router-dom"
import { toast } from "sonner"
import { Ban, Link2, MessageSquarePlus, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader, Pill, StatusBadge } from "@/components/commerce"
import { fmtIrr, fmtUsd, orders } from "@/data/mock"
import { AuditTrail, KV, Section, lines, trail, type TrailItem } from "./_ops/shared"

export default function OrderDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const o = orders.find((x) => x.id === id) ?? orders[0]
  const [refund, setRefund] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [amt, setAmt] = useState(String(o.total))
  const [note, setNote] = useState("")
  const [tl, setTl] = useState<TrailItem[]>(trail)
  const [cancelled, setCancelled] = useState(o.status === "cancelled")
  const add = (what: string) => setTl((t) => [...t, { who: "Sara (ops)", what, when: "just now" }])
  const sub = lines.reduce((s, l) => s + l.usd, 0)
  return (
    <div className="p-6">
      <PageHeader
        title={`Order ${o.id}`}
        description={`${o.date} · ${o.country} ${o.buyer} → ${o.recipient}, ${o.city}`}
        actions={
          <>
            <StatusBadge status={cancelled ? "cancelled" : o.status} />
            <Button variant="outline" onClick={() => nav(`/admin/fulfillment/${o.id}`)}>Open fulfillment</Button>
            <Button variant="outline" onClick={() => { toast.success("Tracking link resent by SMS"); add("resent tracking link") }}><Link2 /> Resend link</Button>
            <Button variant="outline" onClick={() => setNoteOpen(true)}><MessageSquarePlus /> Note</Button>
            <Button variant="outline" onClick={() => setRefund(true)}><RotateCcw /> Refund</Button>
            <Button variant="destructive" disabled={cancelled} onClick={() => { setCancelled(true); toast("Order cancelled, refund queued"); add("cancelled order") }}><Ban /> Cancel</Button>
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Section title={`Lines (${lines.length})`}>
            <Table>
              <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Qty</TableHead><TableHead className="text-end">Est. IRR</TableHead><TableHead className="text-end">Price</TableHead></TableRow></TableHeader>
              <TableBody>
                {lines.map((l) => (
                  <TableRow key={l.id}><TableCell>{l.emoji} {l.name}</TableCell><TableCell>{l.qty}</TableCell><TableCell className="text-end tabular">{fmtIrr(l.estIrr)}</TableCell><TableCell className="text-end tabular">{fmtUsd(l.usd)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="text-end text-sm tabular">Subtotal {fmtUsd(sub)} · Delivery $4.00 · Total <b>{fmtUsd(o.total)}</b></div>
          </Section>
          <Section title="Fulfillment attempts & receipt reconciliation" action={<Link className="text-xs text-brand-600" to={`/admin/fulfillment/${o.id}`}>Open</Link>}>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between rounded-lg border border-line-200 p-3">
                <div><b>Attempt 1</b> · Hyperstar Saadat Abad · phone · {o.fulfiller ?? "unassigned"}<br /><span className="text-xs text-ink-400">Placed 16 Dec 09:10 · receipt pending</span></div>
                <Pill tone="warn">Awaiting receipt</Pill>
              </div>
              <KV k="Estimate" v={fmtIrr(68_900_000)} />
              <KV k="Receipt total (OCR)" v="not yet uploaded" />
            </div>
          </Section>
          <div className="grid gap-4 md:grid-cols-2">
            <Section title="Proof of delivery">
              <div className="flex h-32 items-center justify-center rounded-lg bg-surface-100 text-sm text-ink-400">📷 No POD yet</div>
            </Section>
            <Section title="Gift message">
              <p className="rounded-lg bg-saffron-50 p-3 text-sm">{o.gift ?? "No gift message"}</p>
            </Section>
          </div>
          <Section title="Audit trail"><AuditTrail items={tl} /></Section>
        </div>
        <div className="space-y-4">
          <Section title="Payment">
            <KV k="Stripe charge" v="ch_3Pq…x7Kd" />
            <KV k="Rail" v={o.rail} />
            <KV k="3-D Secure" v={<Pill tone="good">Passed</Pill>} />
            <KV k="Risk score" v={<Pill tone="good">12 / 100 low</Pill>} />
            <KV k="Mode" v={<Pill tone="warn">Test (srtest)</Pill>} />
          </Section>
          <Section title="Customer">
            <div className="text-sm"><b>{o.country} {o.buyer}</b><br /><span className="text-ink-600">ali.r@example.com · 19 orders</span></div>
            <Button variant="outline" size="sm" onClick={() => nav("/admin/customers/c1")}>Open Customer 360</Button>
          </Section>
          <Section title="Delivery">
            <KV k="Area" v={o.city} /><KV k="Day" v={`${o.deliveryDay} · ${o.window}`} /><KV k="Items" v={o.items} />
          </Section>
        </div>
      </div>
      <Dialog open={refund} onOpenChange={setRefund}>
        <DialogContent>
          <DialogHeader><DialogTitle>Refund order {o.id}</DialogTitle><DialogDescription>Full or partial. Goes to original payment method or wallet.</DialogDescription></DialogHeader>
          <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setAmt(String(o.total))}>Full</Button><Button size="sm" variant="outline" onClick={() => setAmt((o.total / 2).toFixed(2))}>Half</Button></div>
          <Input value={amt} onChange={(e) => setAmt(e.target.value)} />
          <Textarea placeholder="Reason (required)" />
          <DialogFooter><Button onClick={() => { setRefund(false); toast.success(`Refund of $${amt} issued`); add(`refunded $${amt}`) }}>Issue refund</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add internal note</DialogTitle></DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Visible to staff only" />
          <DialogFooter><Button onClick={() => { setNoteOpen(false); add(`noted: ${note || "(empty)"}`); setNote(""); toast.success("Note added") }}>Save note</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
