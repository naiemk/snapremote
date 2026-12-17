import { useState } from "react"
import { toast } from "sonner"
import { Area, AreaChart, CartesianGrid, Line, XAxis, YAxis } from "recharts"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { categories, fx, products, fmtUsd } from "@/data/mock"
import { PageHeader, Pill } from "@/components/commerce"
import { DataTable } from "./_fin/ui"

const series = Array.from({ length: 14 }, (_, i) => ({ d: `${3 + i} Dec`, pricing: 1.318 + Math.min(i, 9) * 0.0035 + (i > 11 ? 0.0013 : 0), market: 1.311 + i * 0.002 + (i % 3) * 0.004 }))
const cfg = { pricing: { label: "Target markup", color: "var(--chart-1)" }, market: { label: "Market markup", color: "var(--chart-2)" } } satisfies ChartConfig
const history = [
  { when: "16 Dec 09:40", rate: 1.35, by: "Ops lead", note: "Applied +2.4%, 28 products repriced" },
  { when: "9 Dec 10:05", rate: 1.32, by: "Agent pricing-bot (approved by Olivia)", note: "Applied -0.8%" },
  { when: "2 Dec 09:30", rate: 1.33, by: "Ops lead", note: "Applied +1.1%" },
]

export default function Pricing() {
  const [newRate, setNewRate] = useState(String(fx.marketRate + 0.005))
  const [open, setOpen] = useState(false)
  const [margins, setMargins] = useState<Record<string, string>>(Object.fromEntries(categories.map((c, i) => [c.id, String(22 + (i % 4) * 3)])))
  const [rounding, setRounding] = useState("0.05")
  const rate = +newRate || fx.pricingRate
  const change = (rate / fx.pricingRate - 1) * 100
  const preview = products.slice(0, 8).map((p) => ({ p, next: Math.ceil((p.price * (1 + change / 100)) / +rounding) * +rounding }))
  const gap = ((fx.pricingRate / fx.marketRate - 1) * 100).toFixed(2)

  return (
    <div className="p-6">
      <PageHeader title="Pricing & margins" description="Shop prices and vendor costs are both in USD. The target markup (price ÷ cost) sets shop prices."
        actions={<Button className="bg-brand-600 hover:bg-brand-700" onClick={() => setOpen(true)}>Apply new markup</Button>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><div className="text-xs text-ink-600">Target markup</div><div className="text-xl font-semibold tabular">{fx.pricingRate.toFixed(3)}</div><div className="text-xs text-ink-400">updated {fx.updated}</div></Card>
        <Card className="p-4"><div className="text-xs text-ink-600">Market markup</div><div className="text-xl font-semibold tabular">{fx.marketRate.toFixed(3)}</div></Card>
        <Card className="p-4"><div className="text-xs text-ink-600">Pricing vs market</div><div className="text-xl font-semibold tabular">+{gap}%</div><Pill tone="good">Inside ±3% band</Pill></Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="p-4 lg:col-span-3">
          <h3 className="mb-2 font-semibold">Markup (price ÷ cost), last 14 days</h3>
          <ChartContainer config={cfg} className="h-64 w-full">
            <AreaChart data={series}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="d" tickLine={false} axisLine={false} />
              <YAxis domain={["dataMin - 0.01", "dataMax + 0.01"]} tickFormatter={(v) => v.toFixed(2)} width={44} tickLine={false} axisLine={false} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Area dataKey="pricing" stroke="var(--color-pricing)" fill="var(--color-pricing)" fillOpacity={0.1} type="stepAfter" />
              <Line dataKey="market" stroke="var(--color-market)" dot={false} />
            </AreaChart>
          </ChartContainer>
        </Card>
        <Card className="gap-3 p-4 lg:col-span-2">
          <h3 className="font-semibold">Rounding & rules</h3>
          <Select value={rounding} onValueChange={setRounding}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="0.01">Nearest cent</SelectItem><SelectItem value="0.05">Up to $0.05</SelectItem><SelectItem value="0.1">Up to $0.10</SelectItem></SelectContent></Select>
          <p className="text-xs text-ink-400">Prices below $1 round to $0.05. Markup changes under 1% are batched weekly.</p>
          <Button size="sm" variant="outline" onClick={() => toast.success("Rounding rule saved")}>Save</Button>
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card className="p-0">
          <div className="flex items-center justify-between p-4 pb-2"><h3 className="font-semibold">Target margin by category</h3><Button size="sm" variant="outline" onClick={() => toast.success("Margin rules saved")}>Save</Button></div>
          <DataTable rows={categories} cols={[
            { head: "Category", cell: (c) => `${c.emoji} ${c.name}` },
            { head: "Target margin %", cell: (c) => <Input className="h-7 w-20 tabular" value={margins[c.id]} onChange={(e) => setMargins({ ...margins, [c.id]: e.target.value })} />, className: "text-right" },
          ]} />
        </Card>
        <Card className="p-0">
          <h3 className="p-4 pb-2 font-semibold">Markup history</h3>
          <DataTable rows={history} cols={[
            { head: "When", cell: (h) => h.when }, { head: "Markup", cell: (h) => <span className="tabular">{h.rate.toFixed(2)}</span> },
            { head: "By", cell: (h) => h.by }, { head: "Note", cell: (h) => h.note },
          ]} />
        </Card>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Apply new markup</DialogTitle><DialogDescription>Preview of the first 8 of {products.length} products.</DialogDescription></DialogHeader>
          <div className="flex items-center gap-3"><Input className="w-40 tabular" value={newRate} onChange={(e) => setNewRate(e.target.value.replace(/[^\d.]/g, ""))} /><Pill tone={Math.abs(change) > 3 ? "warn" : "good"}>{change >= 0 ? "+" : ""}{change.toFixed(2)}%</Pill></div>
          <DataTable rows={preview} cols={[
            { head: "Product", cell: ({ p }) => p.name }, { head: "Now", cell: ({ p }) => fmtUsd(p.price), className: "text-right" },
            { head: "New", cell: ({ next }) => fmtUsd(next), className: "text-right font-medium" },
          ]} />
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button className="bg-brand-600 hover:bg-brand-700" onClick={() => { setOpen(false); toast.success(`Markup applied, ${products.length} prices updated`) }}>Apply to all</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
