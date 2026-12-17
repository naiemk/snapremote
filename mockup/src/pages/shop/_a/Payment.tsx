import { useEffect, useState } from "react"
import { Copy, Lock, ShieldCheck, Wallet } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { fmtUsd } from "@/data/mock"
import { cn } from "@/lib/utils"

export type Rail = "card" | "crypto" | "wallet"
const ADDR = "0x7a3F9c21B4e8D05a6C1f2E9b84A0d3c5E7f19B26"

export function CardPanel({ onValid }: { onValid?: (v: boolean) => void }) {
  const [saved, setSaved] = useState("4242")
  useEffect(() => { onValid?.(true) }, [onValid])
  return (
    <div className="space-y-3 rounded-xl border border-line-200 bg-white p-4">
      <RadioGroup value={saved} onValueChange={setSaved} className="gap-2">
        {[["4242", "Visa •••• 4242", "08/28"], ["5100", "Mastercard •••• 5100", "02/27"], ["new", "Use a new card", ""]].map(([v, l, e]) => (
          <Label key={v} htmlFor={"c-" + v} className={cn("flex items-center gap-3 rounded-lg border p-3 font-normal", saved === v ? "border-brand-600 bg-brand-50" : "border-line-200")}>
            <RadioGroupItem value={v} id={"c-" + v} /><span className="flex-1 text-sm">{l}</span><span className="text-xs text-ink-400">{e}</span>
          </Label>
        ))}
      </RadioGroup>
      {saved === "new" && (
        <div className="space-y-3">
          <div className="space-y-1.5"><Label>Card number</Label><Input className="h-11" inputMode="numeric" placeholder="1234 1234 1234 1234" defaultValue="4000 0000 0000 3220" /></div>
          <div className="grid grid-cols-2 gap-3"><div className="space-y-1.5"><Label>Expiry</Label><Input className="h-11" placeholder="MM / YY" defaultValue="11 / 29" /></div><div className="space-y-1.5"><Label>CVC</Label><Input className="h-11" placeholder="CVC" defaultValue="123" /></div></div>
          <div className="space-y-1.5"><Label>Country</Label>
            <Select defaultValue="CA"><SelectTrigger className="h-11 w-full"><SelectValue /></SelectTrigger><SelectContent>{[["CA", "Canada"], ["US", "United States"], ["DE", "Germany"], ["GB", "United Kingdom"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></div>
          <div className="flex items-center gap-2"><Checkbox id="save" defaultChecked /><Label htmlFor="save" className="font-normal">Save this card for future orders</Label></div>
        </div>
      )}
      <div className="flex items-center gap-2 text-xs text-ink-600"><Lock className="size-3.5" /> Charged in USD. Your bank may add a foreign transaction fee. Secured by Stripe-style encryption.</div>
    </div>
  )
}

export function CryptoPanel({ total, onPaid }: { total: number; onPaid: () => void }) {
  const [net, setNet] = useState("usdc-base")
  const [secs, setSecs] = useState(29 * 60 + 42)
  useEffect(() => { const i = setInterval(() => setSecs((s) => Math.max(0, s - 1)), 1000); return () => clearInterval(i) }, [])
  const cells = Array.from({ length: 169 }, (_, i) => { const x = i % 13, y = Math.floor(i / 13); const finder = (x < 4 && y < 4) || (x > 8 && y < 4) || (x < 4 && y > 8); return finder ? (x % 3 !== 1 || y % 3 !== 1 ? (x + y) % 5 !== 0 : true) : (i * 7 + (i % 11) * 3) % 5 < 2 })
  const amt = total.toFixed(2)
  return (
    <div className="space-y-3 rounded-xl border border-line-200 bg-white p-4">
      <div className="flex items-center justify-between"><div><div className="text-xs text-ink-400">Send exactly</div><div className="text-2xl font-bold tabular">{amt} {net.startsWith("usdc") ? "USDC" : "USDT"}</div></div><div className="rounded-full bg-saffron-50 px-2 py-1 text-xs tabular text-[#8a5a00]">Expires {String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}</div></div>
      <Select value={net} onValueChange={setNet}><SelectTrigger className="h-11 w-full"><SelectValue /></SelectTrigger><SelectContent>{[["usdc-base", "USDC · Base (low fee)"], ["usdc-eth", "USDC · Ethereum"], ["usdt-tron", "USDT · Tron"], ["usdt-eth", "USDT · Ethereum"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
      <div className="flex items-center gap-4">
        <div className="grid size-28 shrink-0 grid-cols-13 gap-px rounded-lg border border-line-200 bg-white p-1.5" style={{ gridTemplateColumns: "repeat(13, 1fr)" }}>{cells.map((on, i) => <div key={i} className={on ? "bg-ink-900" : "bg-white"} />)}</div>
        <div className="min-w-0 flex-1 space-y-2"><div className="text-xs text-ink-400">Deposit address</div><div className="break-all rounded-lg bg-surface-100 p-2 font-mono text-xs">{ADDR}</div>
          <Button variant="outline" size="sm" onClick={() => { navigator.clipboard?.writeText(ADDR); toast.success("Address copied") }}><Copy /> Copy address</Button></div>
      </div>
      <p className="text-xs text-ink-600">Send only on the selected network. Underpayments are credited to your wallet. Confirmations needed: 12.</p>
      <Button variant="secondary" className="h-11 w-full" onClick={() => { toast("Watching the chain…", { description: "Found 1 confirmation. Waiting for 11 more." }); setTimeout(onPaid, 900) }}>I've paid</Button>
    </div>
  )
}

export function WalletPanel({ apply, setApply, credit, total }: { apply: boolean; setApply: (b: boolean) => void; credit: number; total: number }) {
  const used = Math.min(credit, total)
  return (
    <div className="space-y-3 rounded-xl border border-line-200 bg-white p-4">
      <div className="flex items-center gap-3"><div className="flex size-10 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Wallet className="size-5" /></div><div className="flex-1"><div className="font-medium">Wallet credit</div><div className="text-xs text-ink-400">Available {fmtUsd(credit)} (refunds & gifts)</div></div><Switch checked={apply} onCheckedChange={setApply} /></div>
      {apply && <div className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Applying {fmtUsd(used)}. Remaining {fmtUsd(total - used)} is charged to your card.</div>}
    </div>
  )
}

export function ThreeDSDialogBody({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [code, setCode] = useState("")
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-info"><ShieldCheck className="size-5" /> Verified by your bank</div>
      <p className="text-sm text-ink-600">Enter the 6-digit code sent to your phone ending 4471 to confirm this payment.</p>
      <Input className="h-12 text-center text-xl tracking-[0.5em]" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="••••••" />
      <div className="flex gap-2"><Button variant="outline" className="h-11 flex-1" onClick={onCancel}>Cancel</Button><Button className="h-11 flex-1" disabled={code.length < 6} onClick={onDone}>Confirm</Button></div>
      <button className="text-xs text-ink-400 underline" onClick={() => setCode("123456")}>Demo: fill code</button>
    </div>
  )
}
