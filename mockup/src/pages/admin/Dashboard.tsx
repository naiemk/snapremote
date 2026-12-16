import { Link, useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { AlertTriangle, Clock, DollarSign, Scale, ShoppingCart, Truck, Users, Wallet, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { KPIStat, PageHeader, Pill, StatusBadge, SlaTimer } from "@/components/commerce"
import { alerts, fmtIrr, fmtUsd, fulfillers, orders, type OrderStatus } from "@/data/mock"
import { Section, sevTone } from "./_ops/shared"

const byHour = [2, 1, 0, 0, 0, 1, 3, 6, 9, 12, 8, 7, 5, 6, 9, 11, 7, 4].map((n, i) => ({ h: `${i + 6}:00`, n }))

export default function Dashboard() {
  const nav = useNavigate()
  const board: OrderStatus[] = ["paid", "arranging", "placed", "out_for_delivery", "delivered", "issue"]
  return (
    <div className="p-6">
      <PageHeader title="Ops dashboard" description="Tue 16 Dec · all times Tehran" actions={<Button variant="outline" onClick={() => toast("Dashboard refreshed")}>Refresh</Button>} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KPIStat label="Orders today" value="41" delta={12} icon={ShoppingCart} hint="vs last Tue" />
        <KPIStat label="GMV today" value={fmtUsd(3020)} delta={-4} icon={DollarSign} />
        <KPIStat label="Unplaced > 2h" value="2" icon={Clock} hint="SLA at risk" />
        <KPIStat label="On-time %" value="94.1%" delta={1.2} icon={CheckCircle2} />
        <KPIStat label="Open disputes" value="2" icon={Scale} hint="$138 at stake" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="SLA board: today's deliveries" className="lg:col-span-2" action={<Link to="/admin/fulfillment" className="text-xs text-brand-600">Open queue</Link>}>
          <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">
            {board.map((s) => (
              <div key={s} className="space-y-1.5 rounded-lg bg-surface-50 p-2">
                <StatusBadge status={s} />
                {orders.filter((o) => o.status === s).slice(0, 2).map((o) => (
                  <Link key={o.id} to={`/admin/orders/${o.id}`} className="block rounded border border-line-200 bg-white p-1.5 text-xs">
                    <div className="font-medium tabular">{o.id}</div>
                    <div className="text-ink-400">{o.window}</div>
                    {o.slaMins && <SlaTimer mins={o.slaMins} />}
                  </Link>
                ))}
              </div>
            ))}
          </div>
        </Section>
        <Section title="Active alerts" action={<Link to="/admin/alerts" className="text-xs text-brand-600">All</Link>}>
          <ul className="space-y-2">
            {alerts.slice(0, 5).map((a) => (
              <li key={a.id}>
                <button onClick={() => nav("/admin/alerts")} className="flex w-full items-start gap-2 text-start text-sm">
                  <Pill tone={sevTone(a.sev)}>{a.sev}</Pill>
                  <span><span className="font-medium">{a.title}</span><br /><span className="text-xs text-ink-400">{a.detail}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Orders by hour" className="lg:col-span-2">
          <ChartContainer config={{ n: { label: "Orders", color: "var(--color-brand-600)" } }} className="h-48 w-full">
            <BarChart data={byHour}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="h" tickLine={false} axisLine={false} interval={2} />
              <YAxis tickLine={false} axisLine={false} width={24} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="n" fill="var(--color-n)" radius={3} />
            </BarChart>
          </ChartContainer>
        </Section>
        <Section title="Fulfiller load">
          <div className="space-y-3">
            {fulfillers.map((f) => (
              <div key={f.id} className="space-y-1 text-sm">
                <div className="flex justify-between"><span>{f.name}</span><span className="tabular text-ink-600">{f.today} tasks · {f.daysCover}d cover</span></div>
                <Progress value={Math.min(100, f.today * 7)} />
              </div>
            ))}
          </div>
        </Section>
        <Section title="Quick actions" className="lg:col-span-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => nav("/admin/fulfillment")}><Truck /> Assign unplaced</Button>
            <Button variant="outline" onClick={() => nav("/admin/fulfillers")}><Wallet /> Top up float ({fmtIrr(120_000_000)})</Button>
            <Button variant="outline" onClick={() => nav("/admin/compliance")}><AlertTriangle /> Review screening hit</Button>
            <Button variant="outline" onClick={() => nav("/admin/care")}><Users /> Care inbox</Button>
            <Button variant="outline" onClick={() => toast.success("Daily ops digest sent to Slack #ops")}>Send digest</Button>
          </div>
        </Section>
      </div>
    </div>
  )
}
