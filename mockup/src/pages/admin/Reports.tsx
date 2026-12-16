import { useState } from "react"
import { toast } from "sonner"
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PageHeader } from "@/components/commerce"
import { usd } from "./_fin/ui"
import { accounts } from "./_fin/data"

const bal = (c: string) => accounts.find((a) => a.code === c)?.bal ?? 0
function Rows({ rows, total }: { rows: [string, number, boolean?][]; total?: [string, number] }) {
  return (
    <div className="text-sm">
      {rows.map(([l, v, b]) => <div key={l} className={`flex justify-between border-b border-line-200 py-1.5 ${b ? "font-semibold" : ""}`}><span>{l}</span><span className="tabular">{usd(v)}</span></div>)}
      {total && <div className="mt-1 flex justify-between rounded bg-brand-50 px-2 py-2 font-semibold"><span>{total[0]}</span><span className="tabular">{usd(total[1])}</span></div>}
    </div>
  )
}
const closeItems = ["All fulfillments reconciled to receipts", "Stripe payouts matched to bank", "Crypto wallets reconciled on-chain", "Float balances confirmed by fulfillers", "FX revaluation posted (7010)", "Disputes accrued", "Review & lock period"]

export default function Reports() {
  const [period, setPeriod] = useState("dec")
  const [done, setDone] = useState<number[]>([0, 1, 2])
  const rev = bal("4000") + bal("4010") + bal("4020") + bal("4200")
  const cogs = bal("5000") + bal("5010") + bal("5020") + bal("5030")
  const opex = bal("6010") + bal("6015") + bal("6300")
  const assets = accounts.filter((a) => a.type === "Asset").reduce((s, a) => s + a.bal, 0)
  const liab = accounts.filter((a) => a.type === "Liability").reduce((s, a) => s + a.bal, 0)
  return (
    <div className="p-6">
      <PageHeader title="Reports & close" actions={<>
        <Select value={period} onValueChange={setPeriod}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="dec">Dec 2026 (MTD)</SelectItem><SelectItem value="nov">Nov 2026</SelectItem><SelectItem value="q4">Q4 2026</SelectItem><SelectItem value="ytd">YTD</SelectItem></SelectContent></Select>
        <Button variant="outline" onClick={() => toast.success("report.csv exported")}><Download className="size-4" /> CSV</Button>
        <Button variant="outline" onClick={() => toast.success("report.pdf exported")}><Download className="size-4" /> PDF</Button></>} />
      <Tabs defaultValue="pl">
        <TabsList><TabsTrigger value="pl">P&L</TabsTrigger><TabsTrigger value="bs">Balance sheet</TabsTrigger><TabsTrigger value="cf">Cash flow</TabsTrigger><TabsTrigger value="close">Monthly close</TabsTrigger></TabsList>
        <TabsContent value="pl"><Card className="max-w-2xl p-5"><Rows rows={[["Product revenue (4000)", bal("4000")], ["Delivery + service fees (4010/4020)", bal("4010") + bal("4020")], ["Refunds & credits (4200)", bal("4200")], ["Net revenue", rev, true], ["COGS (5000-5030)", -cogs], ["Gross profit", rev - cogs, true], ["Payment fees (6010)", -bal("6010")], ["Chargebacks (6015)", -bal("6015")], ["Cloud & software (6300)", -bal("6300")], ["FX (7000)", bal("7000")]]} total={["Net income", rev - cogs - opex + bal("7000")]} /></Card></TabsContent>
        <TabsContent value="bs"><div className="grid max-w-4xl gap-4 sm:grid-cols-2">
          <Card className="p-5"><h3 className="mb-2 font-semibold">Assets</h3><Rows rows={accounts.filter((a) => a.type === "Asset").map((a) => [`${a.code} ${a.name}`, a.bal])} total={["Total assets", assets]} /></Card>
          <Card className="p-5"><h3 className="mb-2 font-semibold">Liabilities & equity</h3><Rows rows={accounts.filter((a) => a.type === "Liability" || a.type === "Equity").map((a) => [`${a.code} ${a.name}`, a.bal])} total={["Total", liab + bal("3000")]} /></Card></div></TabsContent>
        <TabsContent value="cf"><Card className="max-w-2xl p-5"><Rows rows={[["Cash from customers (card + crypto)", 52410], ["Paid to vendors via floats", -34200], ["Fulfiller fees", -2400], ["Processor & network fees", -1420], ["Operating cash flow", 14390, true], ["Float top-ups (IRR)", -9840], ["Opening cash", 61800]]} total={["Closing cash", 66350]} /></Card></TabsContent>
        <TabsContent value="close"><Card className="max-w-2xl gap-3 p-5">
          <Progress value={(done.length / closeItems.length) * 100} />
          {closeItems.map((c, i) => <label key={c} className="flex items-center gap-3 text-sm"><Checkbox checked={done.includes(i)} onCheckedChange={() => setDone((d) => (d.includes(i) ? d.filter((x) => x !== i) : [...d, i]))} />{c}</label>)}
          <Button className="bg-brand-600 hover:bg-brand-700" disabled={done.length < closeItems.length} onClick={() => toast.success("Period locked")}>Close period</Button></Card></TabsContent>
      </Tabs>
    </div>
  )
}
