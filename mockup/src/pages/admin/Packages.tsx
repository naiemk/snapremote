import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { plans, products, fmtUsd } from "@/data/mock"
import { PageHeader, Pill, ProductImage } from "@/components/commerce"
import { DataTable } from "./_fin/ui"

const contents = products.slice(0, 8).map((p, i) => ({ p, qty: [2, 1, 3, 1, 2, 1, 1, 2][i], cost: p.price * (0.7 + (i % 4) / 50) }))

export default function Packages() {
  const [planId, setPlanId] = useState("k2")
  const [price, setPrice] = useState<Record<string, number>>(Object.fromEntries(plans.map((p) => [p.id, p.price])))
  const [swap, setSwap] = useState({ sub: true, price: true, notify: false })
  const plan = plans.find((p) => p.id === planId)!
  const cost = contents.reduce((s, c) => s + c.cost * c.qty, 0) * (plan.items / 24)
  const margin = ((price[planId] - cost) / price[planId]) * 100
  const weeks = ["Wk 1 · 22 Dec", "Wk 2 · 29 Dec", "Wk 3 · 5 Jan", "Wk 4 · 12 Jan"]

  return (
    <div className="p-6">
      <PageHeader title="Package planner" description="Weekly and monthly plans: contents, margin, swap rules, calendar"
        actions={<>
          <Button variant="outline" onClick={() => toast("Draft saved")}>Save draft</Button>
          <Button className="bg-brand-600 hover:bg-brand-700" onClick={() => toast.success(`${plan.name} published for the next 4 weeks`)}>Publish</Button>
        </>} />
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card className="gap-1 p-2">
          {plans.map((p) => (
            <button key={p.id} onClick={() => setPlanId(p.id)} className={`flex items-center gap-3 rounded-lg p-2.5 text-left ${planId === p.id ? "bg-brand-50" : "hover:bg-surface-50"}`}>
              <span className="text-2xl">{p.emoji}</span>
              <div className="flex-1"><div className="text-sm font-medium">{p.name}</div><div className="text-xs text-ink-400">{p.size} · {p.people} · {p.weekly ? "weekly" : "monthly"}</div></div>
              <span className="tabular text-sm">{fmtUsd(price[p.id])}</span>
            </button>
          ))}
        </Card>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4"><div className="text-xs text-ink-600">Cost (est.)</div><div className="text-xl font-semibold tabular">{fmtUsd(cost)}</div></Card>
            <Card className="gap-1 p-4"><div className="text-xs text-ink-600">Price</div>
              <Input className="h-8 w-28 tabular" value={price[planId]} onChange={(e) => setPrice({ ...price, [planId]: +e.target.value || 0 })} /></Card>
            <Card className="p-4"><div className="text-xs text-ink-600">Margin</div><div className="text-xl font-semibold tabular">{margin.toFixed(1)}%</div>
              <Pill tone={margin < 22 ? "warn" : "good"}>{margin < 22 ? "Below 22% target" : "On target"}</Pill></Card>
          </div>
          <Tabs defaultValue="contents">
            <TabsList><TabsTrigger value="contents">Contents</TabsTrigger><TabsTrigger value="swap">Swap rules</TabsTrigger><TabsTrigger value="calendar">Calendar</TabsTrigger></TabsList>
            <TabsContent value="contents">
              <Card className="p-0">
                <DataTable rows={contents} cols={[
                  { head: "Item", cell: (c) => <div className="flex items-center gap-2"><ProductImage p={c.p} size="sm" className="size-8" />{c.p.name}</div> },
                  { head: "Qty", cell: (c) => c.qty, className: "text-right" },
                  { head: "Cost", cell: (c) => <span className="tabular">{fmtUsd(c.cost * c.qty)}</span>, className: "text-right" },
                  { head: "Retail", cell: (c) => <span className="tabular">{fmtUsd(c.p.price * c.qty)}</span>, className: "text-right" },
                ]} />
                <div className="flex gap-2 border-t border-line-200 p-3">
                  <Button size="sm" variant="outline" onClick={() => toast("Item picker opened")}>Add item</Button>
                  <Select defaultValue="all"><SelectTrigger className="h-7 w-44"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">Apply to all tiers</SelectItem><SelectItem value="std">Standard only</SelectItem></SelectContent></Select>
                </div>
              </Card>
            </TabsContent>
            <TabsContent value="swap">
              <Card className="space-y-3 p-5">
                {([["sub", "Auto-substitute within the same group if out of stock"], ["price", "Cap substitute price at +10% of original"], ["notify", "Ask customer before substituting"]] as const).map(([k, l]) => (
                  <div key={k} className="flex items-center justify-between"><span className="text-sm">{l}</span><Switch checked={swap[k]} onCheckedChange={(v) => setSwap({ ...swap, [k]: v })} /></div>
                ))}
                <Button size="sm" variant="outline" onClick={() => toast.success("Swap rules saved")}>Save rules</Button>
              </Card>
            </TabsContent>
            <TabsContent value="calendar">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {weeks.map((w, i) => (
                  <Card key={w} className="gap-2 p-4">
                    <div className="text-sm font-medium">{w}</div>
                    <div className="flex flex-wrap gap-1">{contents.slice(i, i + 4).map((c) => <span key={c.p.id} title={c.p.name} className="text-xl">{c.p.emoji}</span>)}</div>
                    <div className="text-xs text-ink-600">{i === 0 ? "Yalda theme: pomegranate, watermelon" : "Standard rotation"}</div>
                    <Button size="xs" variant="outline" onClick={() => toast(`Editing ${w}`)}>Edit week</Button>
                  </Card>
                ))}
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  )
}
