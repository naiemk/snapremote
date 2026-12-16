import { useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { toast } from "sonner"
import { Camera, Phone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { fmtIrr, vendors } from "@/data/mock"
import { cn } from "@/lib/utils"
import { Stepper, lines } from "../admin/_ops/shared"

type S = "pending" | "found" | "sub" | "none"
export default function Task() {
  const { id } = useParams()
  const nav = useNavigate()
  const [step, setStep] = useState(0)
  const [vendor, setVendor] = useState(vendors[0].id)
  const [st, setSt] = useState<Record<number, S>>(Object.fromEntries(lines.map((l) => [l.id, "pending"])))
  const [receipt, setReceipt] = useState(false)
  const [amount, setAmount] = useState("")
  const [pod, setPod] = useState(false)
  const [name, setName] = useState("")
  const v = vendors.find((x) => x.id === vendor)!
  return (
    <div className="space-y-4">
      <div className="font-semibold tabular">Task {id}</div>
      <Stepper steps={["Place", "Check", "Receipt", "Deliver"]} current={step} />
      {step === 0 && (
        <div className="space-y-3">
          {vendors.slice(0, 4).map((x) => (
            <button key={x.id} onClick={() => setVendor(x.id)} className={cn("block w-full rounded-xl border bg-white p-3 text-start", vendor === x.id ? "border-brand-600 bg-brand-50" : "border-line-200")}>
              <div className="font-medium">{x.name}</div><div className="text-xs text-ink-600">{x.channel} · {x.reliability}%</div>
            </button>
          ))}
          <Button size="lg" variant="outline" className="h-14 w-full text-base" onClick={() => toast(`Calling ${v.name}…`)}><Phone /> Call vendor</Button>
          <Button size="lg" className="h-14 w-full text-base" onClick={() => { toast.success("Order placed"); setStep(1) }}>I placed the order</Button>
        </div>
      )}
      {step === 1 && (
        <div className="space-y-3">
          {lines.map((l) => (
            <Card key={l.id} className="gap-2 p-3">
              <div className="text-sm font-medium">{l.emoji} {l.name} ×{l.qty}</div>
              <div className="grid grid-cols-3 gap-2">
                {([["found", "Found"], ["sub", "Substituted"], ["none", "Unavailable"]] as [S, string][]).map(([k, label]) => (
                  <Button key={k} className="h-12" variant={st[l.id] === k ? "default" : "outline"} onClick={() => setSt({ ...st, [l.id]: k })}>{label}</Button>
                ))}
              </div>
            </Card>
          ))}
          <Button size="lg" className="h-14 w-full text-base" disabled={Object.values(st).includes("pending")} onClick={() => setStep(2)}>Next: receipt</Button>
        </div>
      )}
      {step === 2 && (
        <div className="space-y-3">
          <Button size="lg" variant="outline" className="h-28 w-full flex-col text-base" onClick={() => { setReceipt(true); toast.success("Receipt photo captured") }}><Camera className="size-8" />{receipt ? "Receipt captured" : "Take receipt photo"}</Button>
          <Input className="h-12 text-base" inputMode="numeric" placeholder="Total on receipt (IRR)" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="text-xs text-ink-600">Estimate: {fmtIrr(68_900_000)}</div>
          <Button size="lg" className="h-14 w-full text-base" disabled={!receipt || !amount} onClick={() => { toast.success("Receipt submitted"); setStep(3) }}>Next: deliver</Button>
        </div>
      )}
      {step === 3 && (
        <div className="space-y-3">
          <Button size="lg" variant="outline" className="h-28 w-full flex-col text-base" onClick={() => { setPod(true); toast.success("POD photo captured") }}><Camera className="size-8" />{pod ? "POD captured" : "Take delivery photo"}</Button>
          <Input className="h-12 text-base" placeholder="Name of person who received" value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="lg" className="h-14 w-full text-base" disabled={!pod || !name} onClick={() => { toast.success("Delivered. Nice work."); nav("/fulfiller") }}>Done: mark delivered</Button>
        </div>
      )}
    </div>
  )
}
