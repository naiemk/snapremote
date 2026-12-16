import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Checkbox } from "@/components/ui/checkbox"
import { PageHeader, Pill } from "@/components/commerce"
import { alerts } from "@/data/mock"
import { Section, sevTone } from "./_ops/shared"

const rules = [
  { id: "r1", metric: "Unplaced orders age", cond: ">", thr: "2h", ch: ["Slack", "Telegram"], oncall: "Sara" },
  { id: "r2", metric: "Float days of cover", cond: "<", thr: "1.5 d", ch: ["Telegram", "SMS"], oncall: "Maryam" },
  { id: "r3", metric: "Receipt variance", cond: ">", thr: "8%", ch: ["Slack"], oncall: "Sara" },
  { id: "r4", metric: "Processor exposure", cond: ">", thr: "$5,000", ch: ["Email", "Slack"], oncall: "Maryam" },
]
export default function Alerts() {
  const [list, setList] = useState(alerts.map((a) => ({ ...a, state: "open" as string, owner: "" })))
  const [edit, setEdit] = useState<(typeof rules)[number] | null>(null)
  const upd = (id: string, p: object) => setList(list.map((a) => (a.id === id ? { ...a, ...p } : a)))
  return (
    <div className="p-6">
      <PageHeader title="Alerts & rules" />
      <Tabs defaultValue="active">
        <TabsList><TabsTrigger value="active">Active</TabsTrigger><TabsTrigger value="rules">Rules</TabsTrigger></TabsList>
        <TabsContent value="active">
          <div className="space-y-2">
            {list.map((a) => (
              <div key={a.id} className="flex items-center gap-3 rounded-xl border border-line-200 bg-white p-3">
                <Pill tone={sevTone(a.sev)}>{a.sev}</Pill>
                <div className="flex-1 text-sm"><div className="font-medium">{a.title}</div><div className="text-xs text-ink-400">{a.detail} · {a.when}</div></div>
                {a.owner && <span className="text-xs text-ink-600">{a.owner}</span>}
                {a.state !== "open" ? <Pill tone="neutral">{a.state}</Pill> : (
                  <>
                    <Button size="sm" variant="outline" onClick={() => { upd(a.id, { state: "acknowledged" }); toast.success("Acknowledged") }}>Ack</Button>
                    <Button size="sm" variant="outline" onClick={() => { upd(a.id, { state: "snoozed 1h" }); toast("Snoozed 1h") }}>Snooze</Button>
                    <Button size="sm" variant="outline" onClick={() => { upd(a.id, { owner: "→ Sara" }); toast("Assigned to Sara") }}>Assign</Button>
                  </>
                )}
              </div>
            ))}
          </div>
        </TabsContent>
        <TabsContent value="rules">
          <Section title="Alert rules" action={<Button size="sm" onClick={() => setEdit({ id: "new", metric: "", cond: ">", thr: "", ch: [], oncall: "" })}>New rule</Button>}>
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between border-b border-line-200 py-2 text-sm last:border-0">
                <span>{r.metric} {r.cond} {r.thr}</span><span className="text-ink-600">{r.ch.join(", ")} · on-call {r.oncall}</span>
                <Button size="sm" variant="outline" onClick={() => setEdit(r)}>Edit</Button>
              </div>
            ))}
          </Section>
        </TabsContent>
      </Tabs>
      <Sheet open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <SheetContent className="space-y-3 p-5">
          <SheetHeader className="p-0"><SheetTitle>Alert rule</SheetTitle></SheetHeader>
          {edit && (<>
            <Input defaultValue={edit.metric} placeholder="Metric" />
            <div className="flex gap-2"><Select defaultValue={edit.cond}><SelectTrigger className="w-24"><SelectValue /></SelectTrigger><SelectContent><SelectItem value=">">{">"}</SelectItem><SelectItem value="<">{"<"}</SelectItem></SelectContent></Select><Input defaultValue={edit.thr} placeholder="Threshold" /></div>
            <div className="space-y-1 text-sm">{["Slack", "Telegram", "Email", "SMS"].map((c) => <label key={c} className="flex items-center gap-2"><Checkbox defaultChecked={edit.ch.includes(c)} /> {c}</label>)}</div>
            <Input defaultValue={edit.oncall} placeholder="On-call" />
            <Button onClick={() => { toast.success("Rule saved"); setEdit(null) }}>Save rule</Button>
          </>)}
        </SheetContent>
      </Sheet>
    </div>
  )
}
