import { useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { Bot } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Pill, StatusBadge } from "@/components/commerce"
import { cn } from "@/lib/utils"
import { orders } from "@/data/mock"
import { KV, Section } from "./_ops/shared"

const tickets = [
  { id: 4821, who: "Daniel Brooks", subj: "Where is my mom's order?", order: "SR-10482", msgs: ["Hi, the delivery window said morning and nothing yet. Can you check?"], draft: "Hi Daniel, SR-10482 has been placed with FreshMart and is on track for tomorrow morning. We will send the photo proof as soon as it is delivered." },
  { id: 4820, who: "Olivia T.", subj: "Item was substituted", order: "SR-10476", msgs: ["The lamb was swapped for beef without asking."], draft: "Hi Maryam, sorry about that. The lamb was unavailable and the shop substituted beef. We have credited $14.50 to your wallet." },
  { id: 4819, who: "Tyler S.", subj: "Change delivery day", order: "SR-10480", msgs: ["Can we move this to Friday?"], draft: "Hi Tyler, Dallas, TX delivers Tue/Thu/Sat, so the closest day is Saturday. Shall I move it?" },
  { id: 4818, who: "Megan K.", subj: "Refund request", order: "SR-10481", msgs: ["I paid twice by mistake."], draft: "Hi Neda, I see one charge only. Could you send a screenshot of the second one?" },
]
const macros = ["Delivery on track", "Item substituted", "Refund issued", "Need more info"]

export default function Care() {
  const [sel, setSel] = useState(tickets[0])
  const [reply, setReply] = useState(sel.draft)
  const [sent, setSent] = useState<number[]>([])
  const pick = (t: (typeof tickets)[number]) => { setSel(t); setReply(t.draft) }
  const o = orders.find((x) => x.id === sel.order) ?? orders[0]
  return (
    <div className="grid h-[calc(100svh-3rem)] grid-cols-1 lg:grid-cols-[280px_1fr_280px]">
      <div className="overflow-auto border-e border-line-200 bg-white">
        <div className="border-b border-line-200 p-3 text-sm font-semibold">Inbox ({tickets.length - sent.length})</div>
        {tickets.map((t) => (
          <button key={t.id} onClick={() => pick(t)} className={cn("block w-full border-b border-line-200 p-3 text-start", sel.id === t.id && "bg-brand-50")}>
            <div className="flex justify-between text-sm font-medium">{t.who}{sent.includes(t.id) && <Pill tone="good">sent</Pill>}</div>
            <div className="text-xs text-ink-600">{t.subj}</div>
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-3 overflow-auto p-4">
        <div className="font-semibold">#{sel.id} · {sel.subj}</div>
        {sel.msgs.map((m, i) => <div key={i} className="max-w-md rounded-xl bg-surface-100 p-3 text-sm">{m}</div>)}
        <div className="rounded-xl border border-info/30 bg-info/5 p-3">
          <div className="mb-2 flex items-center gap-2 text-xs text-info"><Bot className="size-4" /> Drafted by care-agent · needs human approval</div>
          <Textarea rows={5} value={reply} onChange={(e) => setReply(e.target.value)} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button onClick={() => { setSent([...sent, sel.id]); toast.success("Reply approved and sent") }}>Approve and send</Button>
            <Button variant="outline" onClick={() => setReply(sel.draft)}>Reset draft</Button>
            <Select onValueChange={(m) => { setReply(`[${m}] ` + reply); toast("Macro inserted") }}><SelectTrigger className="w-44"><SelectValue placeholder="Insert macro" /></SelectTrigger>
              <SelectContent>{macros.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
          </div>
        </div>
      </div>
      <div className="space-y-3 overflow-auto border-s border-line-200 bg-white p-3">
        <Section title="Order context">
          <Link to={`/admin/orders/${o.id}`} className="text-sm font-medium text-brand-600">{o.id}</Link>
          <StatusBadge status={o.status} /><KV k="Recipient" v={o.recipient} /><KV k="Delivery" v={`${o.deliveryDay}`} /><KV k="Vendor" v={o.vendor ?? "n/a"} />
        </Section>
        <Button variant="outline" size="sm" className="w-full" onClick={() => toast.success("Escalated to ops")}>Escalate to ops</Button>
      </div>
    </div>
  )
}
