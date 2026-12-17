import { useState } from "react"
import { toast } from "sonner"
import { Check, Circle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PageHeader, Pill } from "@/components/commerce"
import { Section } from "./_ops/shared"

const hits = [
  { id: "h1", name: "M. Holloway", match: "Michael Holloway (list entry 4471)", score: 0.82, order: "SR-10479" },
  { id: "h2", name: "Alan Baker", match: "Alan Baker Sr. (list entry 1203)", score: 0.74, order: "SR-10470" },
  { id: "h3", name: "Robert Carlton", match: "Robert Carlton Jr. (list entry 889)", score: 0.69, order: "SR-10466" },
]
const gate = [
  { t: "Legal opinion on drop-ship model (OFAC general licence)", ok: true },
  { t: "Sanctions screening vendor integrated", ok: true },
  { t: "Payment processor approval for category", ok: false },
  { t: "Terms, privacy and refund policy reviewed by counsel", ok: false },
  { t: "KYC thresholds signed off by compliance officer", ok: true },
]
const restricted = ["Alcohol", "Prescription medicine", "Tobacco", "Items on SDN-linked brand list", "Cash and gift cards"]
export default function Compliance() {
  const [dec, setDec] = useState<Record<string, string>>({})
  return (
    <div className="p-6">
      <PageHeader title="Compliance & screening" actions={<Pill tone="warn">Production gate: {gate.filter((g) => g.ok).length}/{gate.length} passed (Stripe test mode)</Pill>} />
      <Tabs defaultValue="queue">
        <TabsList><TabsTrigger value="queue">Screening queue</TabsTrigger><TabsTrigger value="prod">Restricted products</TabsTrigger><TabsTrigger value="kyc">KYC thresholds</TabsTrigger><TabsTrigger value="gate">Legal gate</TabsTrigger></TabsList>
        <TabsContent value="queue"><Section title="Fuzzy matches on recipient names">
          {hits.map((h) => (
            <div key={h.id} className="flex items-center gap-3 border-b border-line-200 py-2 text-sm last:border-0">
              <div className="flex-1"><b>{h.name}</b> ≈ {h.match}<div className="text-xs text-ink-400">Order {h.order}</div></div>
              <Pill tone={h.score > 0.8 ? "bad" : "warn"}>{h.score.toFixed(2)}</Pill>
              {dec[h.id] ? <Pill tone={dec[h.id] === "blocked" ? "bad" : "good"}>{dec[h.id]}</Pill> : (<>
                <Button size="sm" variant="outline" onClick={() => { setDec({ ...dec, [h.id]: "approved" }); toast.success("Cleared as false positive") }}>Approve</Button>
                <Button size="sm" variant="destructive" onClick={() => { setDec({ ...dec, [h.id]: "blocked" }); toast("Order blocked, buyer notified") }}>Block</Button>
              </>)}
            </div>
          ))}
        </Section></TabsContent>
        <TabsContent value="prod"><Section title="Restricted products" action={<Button size="sm" variant="outline" onClick={() => toast("Add rule dialog (mock)")}>Add</Button>}>
          <ul className="space-y-1 text-sm">{restricted.map((r) => <li key={r} className="rounded bg-surface-50 p-2">{r}</li>)}</ul></Section></TabsContent>
        <TabsContent value="kyc"><Section title="KYC thresholds">
          {[["Enhanced check above (per order)", "$500"], ["Rolling 30-day spend", "$2,000"], ["New recipients per day", "5"]].map(([k, v]) => (
            <div key={k} className="flex items-center justify-between py-1 text-sm"><span>{k}</span><Input className="h-8 w-28" defaultValue={v} /></div>))}
          <Button size="sm" onClick={() => toast.success("Thresholds saved (needs 2nd approver)")}>Save</Button></Section></TabsContent>
        <TabsContent value="gate"><Section title="Pre-production legal gate"><ul className="space-y-2 text-sm">
          {gate.map((g) => <li key={g.t} className="flex items-center gap-2">{g.ok ? <Check className="size-4 text-brand-600" /> : <Circle className="size-4 text-saffron-500" />}{g.t}</li>)}</ul>
          <p className="text-xs text-ink-400">Live payments stay disabled until every item passes.</p></Section></TabsContent>
      </Tabs>
    </div>
  )
}
