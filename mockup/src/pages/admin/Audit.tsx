import { useState } from "react"
import { Bot, Lock } from "lucide-react"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { PageHeader, Pill } from "@/components/commerce"
import { DataTable, type Col } from "./_ops/DataTable"

const log = [
  { id: "e1", when: "16 Dec 10:42", actor: "Karen (ops)", agent: false, action: "order.assign", entity: "SR-10482", before: '{ "fulfiller": null }', after: '{ "fulfiller": "Jake M." }' },
  { id: "e2", when: "16 Dec 10:31", actor: "pricing-agent", agent: true, action: "markup.propose", entity: "pricing.markup", before: '{ "markup": 1.32 }', after: '{ "markup": 1.35 }' },
  { id: "e3", when: "16 Dec 10:12", actor: "Olivia (CFO)", agent: false, action: "float.topup.approve", entity: "Hannah H.", before: '{ "float": 154 }', after: '{ "float": 269 }' },
  { id: "e4", when: "16 Dec 09:58", actor: "care-agent", agent: true, action: "ticket.draft", entity: "#4821", before: "null", after: '{ "draft": "Hi Daniel, SR-10482…" }' },
  { id: "e5", when: "16 Dec 09:40", actor: "Karen (ops)", agent: false, action: "refund.issue", entity: "SR-10476", before: '{ "refunded": 0 }', after: '{ "refunded": 14.5 }' },
  { id: "e6", when: "15 Dec 18:02", actor: "catalog-agent", agent: true, action: "product.propose", entity: "p29", before: "null", after: '{ "name": "Zereshk 200g" }' },
  { id: "e7", when: "15 Dec 17:20", actor: "Peter (founder)", agent: false, action: "area.disable", entity: "Dallas, TX · Deep Ellum", before: '{ "on": true }', after: '{ "on": false }' },
]
type E = (typeof log)[number]
export default function Audit() {
  const [sel, setSel] = useState<E | null>(null)
  const cols: Col<E>[] = [
    { key: "w", header: "When", cell: (e) => e.when, sort: (e) => e.id },
    { key: "a", header: "Actor", cell: (e) => <span className="flex items-center gap-1">{e.agent && <Bot className="size-3.5 text-info" />}{e.actor}</span> },
    { key: "ac", header: "Action", cell: (e) => <code className="text-xs">{e.action}</code> },
    { key: "en", header: "Entity", cell: (e) => e.entity },
  ]
  return (
    <div className="p-6">
      <PageHeader title="Audit log" description="Append-only. Entries cannot be edited or deleted." actions={<Pill tone="neutral"><Lock className="size-3" /> Immutable</Pill>} />
      <DataTable rows={log} cols={cols} rowId={(e) => e.id} searchText={(e) => `${e.actor} ${e.action} ${e.entity}`}
        chips={[{ label: "Agents", test: (e) => e.agent }, { label: "Humans", test: (e) => !e.agent }, { label: "Money", test: (e) => /refund|float|markup/.test(e.action) }]}
        onRowClick={setSel} selectable={false} />
      <Sheet open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <SheetContent className="space-y-3 p-5">
          <SheetHeader className="p-0"><SheetTitle>{sel?.action}</SheetTitle><SheetDescription>{sel?.actor} · {sel?.when} · {sel?.entity}</SheetDescription></SheetHeader>
          <div className="text-xs font-semibold text-pomegranate-600">Before</div><pre className="rounded bg-pomegranate-600/10 p-2 text-xs">{sel?.before}</pre>
          <div className="text-xs font-semibold text-brand-700">After</div><pre className="rounded bg-brand-50 p-2 text-xs">{sel?.after}</pre>
        </SheetContent>
      </Sheet>
    </div>
  )
}
