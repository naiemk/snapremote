import { Link } from "react-router-dom"
import { toast } from "sonner"
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, XAxis, YAxis } from "recharts"
import { AlertTriangle, DollarSign, Landmark, Percent, Receipt, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { revenueSeries } from "@/data/mock"
import { KPIStat, PageHeader, Pill } from "@/components/commerce"
import { DataTable, usd, usd0 } from "./_fin/ui"

const cfg = { revenue: { label: "Net revenue", color: "var(--chart-1)" }, gm: { label: "Gross margin", color: "var(--chart-2)" } } satisfies ChartConfig
const cash = [["1000", "Crypto treasury", 18420.5], ["1005", "Stripe balance", 6240], ["1006", "Processor reserve", 3100], ["1010", "Bank (foreign)", 41280.75], ["1300", "IRR floats (USD eq.)", 9840.2]] as const
const unrec = [
  { id: "SR-10471", who: "Leila H.", irr: "48.2M", age: "61h" },
  { id: "SR-10466", who: "Leila H.", irr: "12.9M", age: "55h" },
  { id: "SR-10459", who: "Karaj Express", irr: "31.0M", age: "52h" },
]

export default function Finance() {
  const exposure = 6240
  const limit = 5000
  const pct = Math.min(100, (exposure / limit) * 100)
  return (
    <div className="p-6">
      <PageHeader title="CFO dashboard" description="MTD, 1 to 16 Dec · USD · source: ledger" actions={<>
        <Button variant="outline" asChild><Link to="/admin/finance/reports">Reports</Link></Button>
        <Button variant="outline" onClick={() => toast("Exported dashboard.pdf")}>Export</Button></>} />
      {exposure > limit && (
        <Alert className="mb-4 border-pomegranate-600/40 bg-pomegranate-600/5"><ShieldAlert className="size-4 text-pomegranate-600" />
          <AlertTitle>Processor exposure {usd0(exposure)} exceeds the $5,000 limit</AlertTitle>
          <AlertDescription>Next payout tomorrow 06:00 UTC. <button className="underline" onClick={() => toast("Payout requested early")}>Request early payout</button></AlertDescription></Alert>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <KPIStat label="Net revenue" value={usd0(48720)} delta={12.4} icon={DollarSign} />
        <KPIStat label="Gross margin" value="27.8%" delta={1.1} icon={Percent} />
        <KPIStat label="COGS (receipts)" value={usd0(33880)} hint="5000 + 5010" icon={Receipt} />
        <KPIStat label="Processor fees" value={usd0(1420)} hint="2.9% of card vol." icon={Landmark} />
        <KPIStat label="Chargebacks" value="0.42%" delta={-0.1} hint="limit 0.9%" icon={AlertTriangle} />
        <KPIStat label="Deferred revenue" value={usd0(11860 + 5430)} hint="2010 + 2020" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <h3 className="mb-2 font-semibold">Revenue & gross margin</h3>
          <ChartContainer config={cfg} className="h-64 w-full">
            <ComposedChart data={revenueSeries}>
              <CartesianGrid vertical={false} /><XAxis dataKey="d" tickLine={false} axisLine={false} interval={2} />
              <YAxis tickFormatter={(v) => "$" + v / 1000 + "k"} width={40} tickLine={false} axisLine={false} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="revenue" fill="var(--color-revenue)" radius={3} />
              <Bar dataKey="gm" fill="var(--color-gm)" radius={3} />
            </ComposedChart>
          </ChartContainer>
        </Card>
        <Card className="gap-3 p-4">
          <h3 className="font-semibold">Processor exposure</h3>
          <div className="text-3xl font-semibold tabular">{usd0(exposure)}</div>
          <Progress value={pct} className="h-3" />
          <div className="flex justify-between text-xs text-ink-600"><span>$0</span><span>limit {usd0(limit)}</span></div>
          <Pill tone="bad">{Math.round(pct)}% of limit</Pill>
          <Button size="sm" variant="outline" onClick={() => toast.success("Exposure alert acknowledged")}>Acknowledge</Button>
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="p-0">
          <h3 className="p-4 pb-1 font-semibold">Cash by location</h3>
          <DataTable rows={[...cash]} cols={[{ head: "Account", cell: (c) => <span><span className="text-ink-400">{c[0]}</span> {c[1]}</span> }, { head: "USD", cell: (c) => <span className="tabular">{usd(c[2])}</span>, className: "text-right" }]} />
          <div className="flex justify-between border-t border-line-200 p-3 text-sm font-medium"><span>Total</span><span className="tabular">{usd(cash.reduce((s, c) => s + c[2], 0))}</span></div>
        </Card>
        <Card className="p-0">
          <h3 className="p-4 pb-1 font-semibold">Unit economics per order</h3>
          <DataTable rows={[["AOV", 68.4], ["Product COGS", -49.6], ["Vendor delivery", -2.9], ["Fulfiller fee", -3.4], ["Processor fee", -2.1], ["Contribution", 10.4]] as [string, number][]}
            cols={[{ head: "Line", cell: (r) => r[0] }, { head: "USD", cell: (r) => <span className={`tabular ${r[1] < 0 ? "text-ink-600" : "font-medium"}`}>{usd(r[1])}</span>, className: "text-right" }]} />
        </Card>
        <Card className="p-0">
          <div className="flex items-center justify-between p-4 pb-1"><h3 className="font-semibold">Unreconciled receipts &gt;48h</h3><Pill tone="warn">{unrec.length}</Pill></div>
          <DataTable rows={unrec} cols={[{ head: "Order", cell: (r) => r.id }, { head: "Fulfiller", cell: (r) => r.who }, { head: "IRR", cell: (r) => r.irr }, { head: "Age", cell: (r) => <Pill tone="bad">{r.age}</Pill> }]} onRow={(r) => toast(`Nudge sent to ${r.who}`)} />
        </Card>
      </div>
      <Card className="mt-4 p-4">
        <h3 className="mb-2 font-semibold">Deferred revenue unwind (subscriptions + undelivered)</h3>
        <ChartContainer config={{ revenue: { label: "Deferred", color: "var(--chart-3)" } }} className="h-40 w-full">
          <AreaChart data={revenueSeries.map((r, i) => ({ d: r.d, revenue: 17000 - i * 350 + (i % 3) * 600 }))}>
            <XAxis dataKey="d" tickLine={false} axisLine={false} interval={3} /><ChartTooltip content={<ChartTooltipContent />} />
            <Area dataKey="revenue" stroke="var(--color-revenue)" fill="var(--color-revenue)" fillOpacity={0.15} />
          </AreaChart>
        </ChartContainer>
      </Card>
    </div>
  )
}
