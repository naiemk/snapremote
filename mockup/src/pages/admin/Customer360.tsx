import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader, Pill, StatusBadge } from "@/components/commerce"
import { buyer, fmtUsd, orders, recipients } from "@/data/mock"
import { KV, Section, customers } from "./_ops/shared"

export default function Customer360() {
  const { id } = useParams()
  const c = customers.find((x) => x.id === id) ?? customers[0]
  const [notes, setNotes] = useState(["Prefers WhatsApp. Sends gifts for birthdays and New Year.", "Dispute on SR-10312 resolved with credit."])
  const [note, setNote] = useState("")
  const mine = orders.filter((o) => o.buyer === c.name)
  return (
    <div className="p-6">
      <PageHeader title={`${c.country} ${c.name}`} description={c.email} actions={<><Pill tone="good">Screening clear</Pill><Button variant="outline" onClick={() => toast("Password reset email sent")}>Reset password</Button><Button variant="destructive" onClick={() => toast("Account flagged for review")}>Flag</Button></>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Section title="LTV"><div className="text-xl font-semibold tabular">{fmtUsd(c.ltv)}</div></Section>
        <Section title="Orders"><div className="text-xl font-semibold">{c.orders}</div></Section>
        <Section title="Wallet"><div className="text-xl font-semibold tabular">{fmtUsd(buyer.wallet)}</div></Section>
        <Section title="Risk"><Pill tone={c.risk === "high" ? "bad" : c.risk === "med" ? "warn" : "good"}>{c.risk}</Pill></Section>
      </div>
      <Tabs defaultValue="orders">
        <TabsList><TabsTrigger value="orders">Orders</TabsTrigger><TabsTrigger value="rec">Recipients</TabsTrigger><TabsTrigger value="pay">Payments</TabsTrigger><TabsTrigger value="disp">Disputes</TabsTrigger><TabsTrigger value="wallet">Wallet</TabsTrigger><TabsTrigger value="notes">Notes</TabsTrigger><TabsTrigger value="care">Care</TabsTrigger></TabsList>
        <TabsContent value="orders"><Section title="Orders">
          <Table><TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Date</TableHead><TableHead>Status</TableHead><TableHead className="text-end">Total</TableHead></TableRow></TableHeader>
            <TableBody>{(mine.length ? mine : orders.slice(0, 3)).map((o) => <TableRow key={o.id}><TableCell><Link className="text-brand-600" to={`/admin/orders/${o.id}`}>{o.id}</Link></TableCell><TableCell>{o.date}</TableCell><TableCell><StatusBadge status={o.status} /></TableCell><TableCell className="text-end tabular">{fmtUsd(o.total)}</TableCell></TableRow>)}</TableBody></Table></Section></TabsContent>
        <TabsContent value="rec"><Section title="Recipients"><ul className="space-y-1 text-sm">{recipients.map((r) => <li key={r.id}>{r.avatar} <b>{r.name}</b> · {r.city}, {r.district}</li>)}</ul></Section></TabsContent>
        <TabsContent value="pay"><Section title="Payments"><KV k="Visa ••4242" v="default" /><KV k="Mastercard ••5100" v="" /><KV k="Chargebacks" v="0" /></Section></TabsContent>
        <TabsContent value="disp"><Section title="Disputes"><p className="text-sm text-ink-600">1 closed (won) · 0 open</p></Section></TabsContent>
        <TabsContent value="wallet"><Section title="Wallet" action={<Button size="sm" variant="outline" onClick={() => toast.success("$5.00 credit added")}>Add $5 credit</Button>}><KV k="Balance" v={fmtUsd(buyer.wallet)} /><KV k="Last credit" v="$3.20 · SR-10476 unavailable item" /></Section></TabsContent>
        <TabsContent value="notes"><Section title="Notes">
          <ul className="space-y-1 text-sm">{notes.map((n, i) => <li key={i} className="rounded bg-surface-50 p-2">{n}</li>)}</ul>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add note" />
          <Button size="sm" onClick={() => { if (note) setNotes([...notes, note]); setNote(""); toast.success("Note saved") }}>Save note</Button></Section></TabsContent>
        <TabsContent value="care"><Section title="Care tickets"><Link to="/admin/care" className="text-sm text-brand-600">#4821 Late delivery question (open)</Link></Section></TabsContent>
      </Tabs>
    </div>
  )
}
