import { useState } from "react"
import { toast } from "sonner"
import { Bot, Check, Pencil, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PageHeader, Pill, EmptyState } from "@/components/commerce"

type Kind = "price" | "product" | "translation" | "reply"
type Prop = { id: string; kind: Kind; agent: string; conf: number; title: string; before: string; after: string; why: string; state: "pending" | "approved" | "rejected" }
const kindLabel: Record<Kind, string> = { price: "Price change", product: "New product", translation: "Translation fix", reply: "Care reply" }
const seed: Prop[] = [
  { id: "r1", kind: "price", agent: "pricing-bot", conf: 94, title: "Pomegranates", before: "$3.20", after: "$3.40", why: "Vendor costs rose 2.4%, margin fell to 21%", state: "pending" },
  { id: "r2", kind: "price", agent: "pricing-bot", conf: 91, title: "Sunflower oil 1.8 L", before: "$4.20", after: "$4.55", why: "Last 3 receipts +8% vs. the current price", state: "pending" },
  { id: "r3", kind: "product", agent: "catalog-agent", conf: 78, title: "Kashk (Tabriz) 500 g", before: "(none)", after: "New product, Dairy, est. $3.10, FA: کشک تبریز", why: "Requested by 14 customers, vendor v3 lists it", state: "pending" },
  { id: "r4", kind: "translation", agent: "translator", conf: 88, title: "Ghormeh sabzi mix", before: "سبزی قورمه خرد شده", after: "سبزی قورمه‌ای خرد‌شده", why: "Correct ZWNJ and compound spelling", state: "pending" },
  { id: "r5", kind: "reply", agent: "care-assist", conf: 72, title: "Ticket T-2291 · late delivery", before: "(no reply)", after: "Dear Sara, sorry for the delay. Your order is out for delivery and will arrive by 2 pm. We added $3 credit.", why: "Order SR-10481 delayed 4h; policy allows $3 credit", state: "pending" },
  { id: "r6", kind: "translation", agent: "translator", conf: 96, title: "Holiday feast box", before: "جعبه شب یلدا", after: "جعبهٔ شب یلدا", why: "Brand term consistency", state: "pending" },
]

export default function Review() {
  const [items, setItems] = useState(seed)
  const [tab, setTab] = useState("pending")
  const [sel, setSel] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const set = (ids: string[], state: Prop["state"]) => { setItems((x) => x.map((i) => (ids.includes(i.id) ? { ...i, state } : i))); setSel([]) }
  const shown = items.filter((i) => tab === "all" || i.state === tab)

  return (
    <div className="p-6">
      <PageHeader title="Review queue" description="Agents propose, humans approve. Nothing below is live until approved."
        actions={<Button className="bg-brand-600 hover:bg-brand-700" disabled={!sel.length} onClick={() => { set(sel, "approved"); toast.success(`${sel.length} proposals approved`) }}>Approve selected ({sel.length})</Button>} />
      <Tabs value={tab} onValueChange={setTab} className="mb-3">
        <TabsList>
          <TabsTrigger value="pending">Pending ({items.filter((i) => i.state === "pending").length})</TabsTrigger>
          <TabsTrigger value="approved">Approved</TabsTrigger>
          <TabsTrigger value="rejected">Rejected</TabsTrigger>
          <TabsTrigger value="all">All</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="space-y-3">
        {shown.length === 0 && <Card><EmptyState emoji="✅" title="Queue is clear" body="New agent proposals will show up here." /></Card>}
        {shown.map((p) => (
          <Card key={p.id} className="gap-3 p-4">
            <div className="flex flex-wrap items-center gap-3">
              {p.state === "pending" && <Checkbox checked={sel.includes(p.id)} onCheckedChange={() => setSel((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))} />}
              <Pill tone="info">{kindLabel[p.kind]}</Pill>
              <span className="font-medium">{p.title}</span>
              <span className="ml-auto flex items-center gap-2 text-xs text-ink-600"><Bot className="size-3.5" />{p.agent}
                <Pill tone={p.conf >= 90 ? "good" : p.conf >= 80 ? "warn" : "bad"}>{p.conf}% confidence</Pill></span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-md bg-pomegranate-600/10 p-3 text-sm"><div className="mb-1 text-xs font-medium text-pomegranate-600">Before</div>{p.before}</div>
              <div className="rounded-md bg-brand-50 p-3 text-sm">
                <div className="mb-1 text-xs font-medium text-brand-700">After</div>
                {editing === p.id ? <Input value={draft} onChange={(e) => setDraft(e.target.value)} className="bg-white" /> : p.after}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-600">Why: {p.why}</p>
              {p.state === "pending" ? (
                <div className="flex gap-2">
                  {editing === p.id ? (
                    <Button size="sm" variant="outline" onClick={() => { setItems((x) => x.map((i) => (i.id === p.id ? { ...i, after: draft } : i))); setEditing(null); toast("Edit saved") }}>Save edit</Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => { setEditing(p.id); setDraft(p.after) }}><Pencil className="size-3.5" /> Edit</Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => { set([p.id], "rejected"); toast("Rejected, agent notified") }}><X className="size-3.5" /> Reject</Button>
                  <Button size="sm" className="bg-brand-600 hover:bg-brand-700" onClick={() => { set([p.id], "approved"); toast.success("Approved and applied") }}><Check className="size-3.5" /> Approve</Button>
                </div>
              ) : <Pill tone={p.state === "approved" ? "good" : "bad"}>{p.state}</Pill>}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
