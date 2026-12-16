import { useState } from "react"
import { useParams } from "react-router-dom"
import { toast } from "sonner"
import { AlertTriangle, Camera, CheckCircle2, Phone, Send, Smartphone, Upload } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { PageHeader, Pill, StatusBadge } from "@/components/commerce"
import { fmtIrr, fmtUsd, orders, vendors } from "@/data/mock"
import { KV, Section, lines } from "./_ops/shared"

type LS = "ordered" | "found" | "substituted" | "unavailable"
const lineTone = { ordered: "neutral", found: "good", substituted: "warn", unavailable: "bad" } as const

export default function FulfillmentDetail() {
  const { id } = useParams()
  const o = orders.find((x) => x.id === id) ?? orders[0]
  const suggested = vendors.filter((v) => v.areas.some((a) => o.city.includes(a))).sort((a, b) => b.reliability - a.reliability)
  const [vendor, setVendor] = useState((suggested[0] ?? vendors[0]).id)
  const [channel, setChannel] = useState("phone")
  const [placed, setPlaced] = useState(false)
  const [ls, setLs] = useState<Record<number, LS>>(Object.fromEntries(lines.map((l) => [l.id, "ordered"])))
  const [actual, setActual] = useState<Record<number, number>>(Object.fromEntries(lines.map((l) => [l.id, l.estIrr])))
  const [receipt, setReceipt] = useState(false)
  const [pod, setPod] = useState(false)
  const [delivered, setDelivered] = useState(false)
  const v = vendors.find((x) => x.id === vendor)!
  const est = lines.reduce((s, l) => s + l.estIrr, 0)
  const act = lines.reduce((s, l) => s + (ls[l.id] === "unavailable" ? 0 : actual[l.id]), 0)
  const ocr = receipt ? Math.round(act * 1.0 + (ls[6] === "unavailable" ? 0 : 0) + 5_400_000) : 0
  const variance = receipt ? ((ocr - est) / est) * 100 : 0
  const refundUsd = lines.filter((l) => ls[l.id] === "unavailable").reduce((s, l) => s + l.usd, 0)
  return (
    <div className="p-6">
      <PageHeader title={`Fulfillment ${o.id}`} description={`${o.recipient} · ${o.city} · ${o.deliveryDay} ${o.window}`} actions={<StatusBadge status={delivered ? "delivered" : placed ? "placed" : o.status} />} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Section title="1. Vendor and placement">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <span className="text-xs text-ink-600">Vendor (suggested by area and reliability)</span>
                <Select value={vendor} onValueChange={setVendor}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{vendors.map((x) => <SelectItem key={x.id} value={x.id}>{x.name} · {x.reliability}%{suggested[0]?.id === x.id ? " (suggested)" : ""}</SelectItem>)}</SelectContent>
                </Select>
                <div className="text-xs text-ink-400">{v.type} · fee {fmtIrr(v.fee)} · avg {v.avgPlaceMins} min</div>
              </div>
              <div className="space-y-1.5">
                <span className="text-xs text-ink-600">Channel</span>
                <ToggleGroup type="single" value={channel} onValueChange={(x) => x && setChannel(x)} variant="outline">
                  <ToggleGroupItem value="phone"><Phone /> Phone</ToggleGroupItem>
                  <ToggleGroupItem value="app"><Smartphone /> App</ToggleGroupItem>
                  <ToggleGroupItem value="telegram"><Send /> Telegram</ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>
            <div className="flex gap-2">
              <Button disabled={placed} onClick={() => { setPlaced(true); toast.success(`Placed with ${v.name} via ${channel}`) }}>{placed ? "Placed" : "Mark order placed"}</Button>
              {placed && <Button variant="outline" onClick={() => { setPlaced(false); setReceipt(false); toast("Vendor failed. Pick another vendor and place again.") }}>Vendor failed: re-place</Button>}
            </div>
          </Section>
          <Section title="2. Lines" action={<span className="text-xs text-ink-600">Est. {fmtIrr(est)}</span>}>
            <div className="space-y-2">
              {lines.map((l) => (
                <div key={l.id} className="grid items-center gap-2 rounded-lg border border-line-200 p-2 text-sm md:grid-cols-[1fr_150px_150px]">
                  <div>{l.emoji} {l.name} <span className="text-ink-400">×{l.qty}</span> <Pill tone={lineTone[ls[l.id]]}>{ls[l.id]}</Pill></div>
                  <Select value={ls[l.id]} onValueChange={(x) => setLs({ ...ls, [l.id]: x as LS })}>
                    <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                    <SelectContent>{(["ordered", "found", "substituted", "unavailable"] as LS[]).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                  </Select>
                  <div className="flex items-center gap-1"><span className="text-xs text-ink-400 tabular">est {(l.estIrr / 1e6).toFixed(1)}M</span>
                    <Input className="h-8 tabular" value={actual[l.id]} onChange={(e) => setActual({ ...actual, [l.id]: Number(e.target.value.replace(/\D/g, "")) })} /></div>
                </div>
              ))}
            </div>
          </Section>
          <Section title="3. Receipt (ReceiptCapture)">
            {!receipt ? (
              <Button variant="outline" disabled={!placed} onClick={() => { setReceipt(true); toast.success("Receipt uploaded, OCR complete") }}><Upload /> Upload vendor receipt</Button>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex h-32 items-center justify-center rounded-lg bg-surface-100 text-sm text-ink-400">🧾 receipt_{o.id}.jpg</div>
                <div>
                  <KV k="Estimate" v={fmtIrr(est)} /><KV k="OCR total" v={fmtIrr(ocr)} />
                  <KV k="Variance" v={<Pill tone={Math.abs(variance) > 8 ? "bad" : "good"}>{variance.toFixed(1)}%</Pill>} />
                </div>
                {Math.abs(variance) > 8 && (
                  <Alert variant="destructive" className="md:col-span-2"><AlertTriangle /><AlertTitle>Variance above 8%</AlertTitle>
                    <AlertDescription>Flagged for finance review. <button className="underline" onClick={() => toast("Escalated to finance")}>Escalate</button></AlertDescription></Alert>
                )}
              </div>
            )}
          </Section>
          <Section title="4. Proof of delivery">
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!receipt} onClick={() => { setPod(true); toast.success("POD photo uploaded") }}><Camera /> {pod ? "POD uploaded" : "Upload POD"}</Button>
              <Button disabled={!pod || delivered} onClick={() => { setDelivered(true); toast.success("Delivered. Buyer notified, settle-up posted.") }}><CheckCircle2 /> Mark delivered</Button>
            </div>
          </Section>
        </div>
        <div className="space-y-4">
          <Section title="Settle-up preview (buyer wallet)">
            <KV k="Paid" v={fmtUsd(o.total)} />
            <KV k="Unavailable items" v={`- ${fmtUsd(refundUsd)}`} />
            <KV k="Credit to wallet" v={<span className="text-brand-700">{fmtUsd(refundUsd)}</span>} />
            <KV k="Vendor cost (IRR)" v={fmtIrr(receipt ? ocr : act)} />
            <KV k="COGS at 1,042,500" v={fmtUsd((receipt ? ocr : act) / 1_042_500)} />
            <Button variant="outline" size="sm" onClick={() => toast.success("Settle-up posted")} disabled={!delivered}>Post settle-up</Button>
          </Section>
          <Section title="Order"><KV k="Buyer" v={`${o.country} ${o.buyer}`} /><KV k="Fulfiller" v={o.fulfiller ?? "Unassigned"} /><KV k="Items" v={o.items} /></Section>
        </div>
      </div>
    </div>
  )
}
