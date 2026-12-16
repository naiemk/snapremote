import { useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { Copy, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PageHeader, Pill } from "@/components/commerce"
import { DataTable, Field } from "./_fin/ui"

const tools: Record<string, string[]> = {
  catalog: ["catalog.search", "catalog.propose_price", "catalog.propose_product", "catalog.propose_translation"],
  orders: ["orders.get", "orders.list", "orders.add_note"],
  fulfillment: ["fulfillment.queue", "fulfillment.suggest_vendor"],
  dispute: ["dispute.get", "dispute.draft_evidence"],
  "finance (read-only)": ["finance.kpis", "finance.ledger_query", "finance.exposure"],
}
const scopes = Object.keys(tools)
const init = [
  { id: "t1", name: "pricing-bot", scopes: ["catalog", "finance (read-only)"], created: "2 Nov", used: "3 min ago" },
  { id: "t2", name: "catalog-agent", scopes: ["catalog"], created: "10 Nov", used: "1 h ago" },
  { id: "t3", name: "care-assist", scopes: ["orders", "dispute"], created: "28 Nov", used: "12 min ago" },
]
const log = [
  ["09:41", "pricing-bot", "catalog.propose_price", "p1 $3.20 → $3.40", "proposal"],
  ["09:38", "care-assist", "orders.get", "SR-10481", "ok"],
  ["09:30", "catalog-agent", "catalog.propose_product", "Kashk (Tabriz)", "proposal"],
  ["09:12", "pricing-bot", "finance.kpis", "MTD", "ok"],
  ["08:55", "care-assist", "dispute.draft_evidence", "dp_8821", "proposal"],
  ["08:40", "pricing-bot", "orders.list", "scope denied", "denied"],
]

export default function Agents() {
  const [toks, setToks] = useState(init)
  const [dlg, setDlg] = useState(false)
  const [shown, setShown] = useState<string | null>(null)
  const [sel, setSel] = useState<string[]>(["catalog"])
  const [name, setName] = useState("")
  const [g, setG] = useState({ price: true, product: true, reply: true, wire: true })
  return (
    <div className="p-6">
      <PageHeader title="Agents & MCP" description="Agents act through scoped tokens and propose; humans approve" actions={<>
        <Button variant="outline" asChild><Link to="/admin/review">Proposals (6 pending)</Link></Button>
        <Button className="bg-brand-600 hover:bg-brand-700" onClick={() => { setDlg(true); setShown(null) }}><Plus className="size-4" /> Create token</Button></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="gap-3 p-4 lg:col-span-1">
          <h3 className="font-semibold">MCP server</h3>
          <div className="flex items-center gap-2 rounded-md bg-surface-100 p-2 text-xs"><code className="flex-1 truncate">https://mcp.srtest.snapremote.app/v1</code>
            <Button size="icon-xs" variant="ghost" onClick={() => toast("Endpoint copied")}><Copy /></Button></div>
          <div className="flex gap-2"><Pill tone="good">Online</Pill><Pill tone="warn">srtest · Stripe test mode</Pill></div>
          {Object.entries(tools).map(([g2, ts]) => (
            <div key={g2}><div className="mb-1 text-xs font-medium text-ink-600">{g2}</div><div className="flex flex-wrap gap-1">{ts.map((t) => <Badge key={t} variant="secondary" className="font-mono text-[10px]">{t}</Badge>)}</div></div>
          ))}
        </Card>
        <div className="space-y-4 lg:col-span-2">
          <Card className="p-0"><h3 className="p-4 pb-1 font-semibold">Agent tokens</h3>
            <DataTable rows={toks} cols={[
              { head: "Agent", cell: (t) => t.name }, { head: "Scopes", cell: (t) => <div className="flex flex-wrap gap-1">{t.scopes.map((s) => <Badge key={s} variant="outline">{s}</Badge>)}</div> },
              { head: "Created", cell: (t) => t.created }, { head: "Last used", cell: (t) => t.used },
              { head: "", cell: (t) => <Button size="xs" variant="outline" onClick={() => { setToks((x) => x.filter((y) => y.id !== t.id)); toast(`Token for ${t.name} revoked`) }}>Revoke</Button> },
            ]} /></Card>
          <Card className="gap-3 p-4"><h3 className="font-semibold">Guardrails</h3>
            {([["price", "Require approval for price changes"], ["product", "Require approval for new products"], ["reply", "Require approval for customer replies"], ["wire", "Agents can never move money (hard rule)"]] as const).map(([k, l]) => (
              <div key={k} className="flex items-center justify-between text-sm"><span>{l}</span><Switch checked={g[k]} disabled={k === "wire"} onCheckedChange={(v) => { setG({ ...g, [k]: v }); toast(`${l}: ${v ? "on" : "off"}`) }} /></div>))}
            <div className="grid gap-3 sm:grid-cols-2"><Field label="Max price change per proposal (%)"><Input defaultValue="10" /></Field><Field label="Max proposals per hour"><Input defaultValue="30" /></Field></div>
            <Button size="sm" variant="outline" className="w-fit" onClick={() => toast.success("Guardrails saved")}>Save limits</Button></Card>
        </div>
      </div>
      <Card className="mt-4 p-0"><h3 className="p-4 pb-1 font-semibold">Activity log</h3>
        <DataTable rows={log} cols={[{ head: "Time", cell: (r) => r[0] }, { head: "Agent", cell: (r) => r[1] }, { head: "Tool", cell: (r) => <code className="text-xs">{r[2]}</code> }, { head: "Args", cell: (r) => r[3] }, { head: "Result", cell: (r) => <Pill tone={r[4] === "ok" ? "good" : r[4] === "denied" ? "bad" : "info"}>{r[4]}</Pill> }]} /></Card>
      <Dialog open={dlg} onOpenChange={setDlg}><DialogContent>
        <DialogHeader><DialogTitle>{shown ? "Token created" : "Create agent token"}</DialogTitle><DialogDescription>{shown ? "Copy it now. It will not be shown again." : "Choose a name and scopes."}</DialogDescription></DialogHeader>
        {shown ? <div className="flex items-center gap-2 rounded-md bg-surface-100 p-3"><code className="flex-1 break-all text-xs">{shown}</code><Button size="icon-xs" variant="ghost" onClick={() => toast("Token copied")}><Copy /></Button></div> : <>
          <Field label="Agent name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. menu-writer" /></Field>
          <div className="grid grid-cols-2 gap-2">{scopes.map((s) => <label key={s} className="flex items-center gap-2 text-sm"><Checkbox checked={sel.includes(s)} onCheckedChange={() => setSel((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]))} />{s}</label>)}</div></>}
        <DialogFooter>{shown ? <Button onClick={() => setDlg(false)}>Done</Button> : <Button className="bg-brand-600" onClick={() => { const n = name || "new-agent"; setToks((t) => [...t, { id: "t" + t.length + 9, name: n, scopes: sel, created: "today", used: "never" }]); setShown("sr_mcp_test_9fK2xQ7LmB4vTz81aPd0")}}>Create</Button>}</DialogFooter>
      </DialogContent></Dialog>
    </div>
  )
}
