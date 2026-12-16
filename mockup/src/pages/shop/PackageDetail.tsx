import { useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { Repeat } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ProductImage } from "@/components/commerce"
import { fmtUsd, plans, productById, recipients } from "@/data/mock"
import { useApp } from "@/lib/store"

const baseIds = ["p15", "p1", "p4", "p11", "p12", "p19", "p9", "p13", "p3", "p2", "p16", "p17"]
const swaps = ["p25", "p26", "p21", "p10", "p28", "p14"]

export default function PackageDetail() {
  const { id = "k2" } = useParams()
  const plan = plans.find((p) => p.id === id) ?? plans[1]
  const { t, lang, activeRecipientId } = useApp()
  const nav = useNavigate()
  const [items, setItems] = useState(baseIds)
  const [swapIdx, setSwapIdx] = useState<number | null>(null)
  const [rid, setRid] = useState(activeRecipientId)
  const [freq, setFreq] = useState(plan.weekly ? "weekly" : "monthly")
  const [day, setDay] = useState("wed")
  const [start, setStart] = useState<Date | undefined>(new Date(2026, 11, 17))
  const per = plan.price
  const mult = freq === "weekly" ? 1 : freq === "biweekly" ? 2 : 1
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4">
      <div className="flex items-center gap-4"><div className="flex size-20 items-center justify-center rounded-2xl bg-brand-50 text-5xl">{plan.emoji}</div>
        <div><h1 className="text-xl font-bold">{plan.name}</h1><div className="text-sm text-ink-600">{plan.people} · {plan.tier} · {plan.items} {t("items", "قلم")}</div>{plan.tag && <Badge className="mt-1 bg-saffron-500 text-ink-900">{plan.tag}</Badge>}</div></div>
      <div className="grid gap-5 md:grid-cols-[1fr_340px]">
        <section>
          <h2 className="mb-2 font-semibold">{t("What's inside", "داخل بسته")}</h2>
          <Card className="divide-y divide-line-200 gap-0 p-0">
            {items.map((pid, i) => { const p = productById(pid); return (
              <div key={i} className="flex items-center gap-3 p-3"><ProductImage p={p} size="sm" className="size-12 shrink-0" />
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{lang === "fa" ? p.fa : p.name}</div><div className="text-xs text-ink-400">{p.unit}</div></div>
                <Button variant="outline" size="sm" onClick={() => setSwapIdx(i)}><Repeat /> {t("Swap", "تعویض")}</Button></div>
            ) })}
            <div className="p-3 text-xs text-ink-400">+ {Math.max(0, plan.items - items.length)} {t("more staples chosen by our team", "قلم دیگر به انتخاب ما")}</div>
          </Card>
        </section>
        <Card className="h-fit gap-4 p-4">
          <div className="space-y-1.5"><Label>{t("Deliver to", "تحویل به")}</Label>
            <Select value={rid} onValueChange={setRid}><SelectTrigger className="h-11 w-full"><SelectValue /></SelectTrigger><SelectContent>{recipients.map((r) => <SelectItem key={r.id} value={r.id}>{r.avatar} {r.name}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><Label>{t("Frequency", "تناوب")}</Label>
            <ToggleGroup type="single" variant="outline" value={freq} onValueChange={(v) => v && setFreq(v)} className="w-full"><ToggleGroupItem value="weekly" className="h-10 flex-1">{t("Weekly", "هفتگی")}</ToggleGroupItem><ToggleGroupItem value="biweekly" className="h-10 flex-1">{t("Every 2 wks", "دو هفته")}</ToggleGroupItem><ToggleGroupItem value="monthly" className="h-10 flex-1">{t("Monthly", "ماهانه")}</ToggleGroupItem></ToggleGroup></div>
          <div className="space-y-1.5"><Label>{t("Delivery day", "روز تحویل")}</Label>
            <Select value={day} onValueChange={setDay}><SelectTrigger className="h-11 w-full"><SelectValue /></SelectTrigger><SelectContent>{[["wed", "Wednesdays"], ["thu", "Thursdays"], ["fri", "Fridays"], ["sat", "Saturdays"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><Label>{t("Start date", "تاریخ شروع")}</Label>
            <Popover><PopoverTrigger asChild><Button variant="outline" className="h-11 w-full justify-start">{start?.toDateString() ?? "Pick a date"}</Button></PopoverTrigger><PopoverContent className="w-auto p-0"><Calendar mode="single" selected={start} onSelect={setStart} disabled={{ before: new Date(2026, 11, 17) }} /></PopoverContent></Popover></div>
          <div className="rounded-lg bg-surface-100 p-3 text-sm"><div className="flex justify-between"><span>{t("Per delivery", "هر تحویل")}</span><b className="tabular">{fmtUsd(per)}</b></div><div className="text-xs text-ink-600">{freq === "weekly" ? "Charged every week" : freq === "biweekly" ? "Charged every 2 weeks" : "Charged monthly"}. Weighed items settle after delivery. {mult === 2 && ""}</div></div>
          <Button className="h-12 text-base" onClick={() => { toast.success(t("Subscription started", "اشتراک شروع شد"), { description: `${plan.name} → ${recipients.find((r) => r.id === rid)?.name}` }); nav("/shop/subscriptions/s1") }}>{t("Subscribe", "اشتراک")} · {fmtUsd(per)}</Button>
        </Card>
      </div>
      <Sheet open={swapIdx !== null} onOpenChange={(o) => !o && setSwapIdx(null)}>
        <SheetContent side="bottom" className="max-h-[80svh] overflow-y-auto">
          <SheetHeader><SheetTitle>{t("Swap for", "تعویض با")}</SheetTitle></SheetHeader>
          <div className="space-y-2 p-4">{swaps.map((sid) => { const p = productById(sid); return (
            <button key={sid} className="flex w-full items-center gap-3 rounded-xl border border-line-200 p-2 text-start" onClick={() => { setItems((l) => l.map((x, i) => (i === swapIdx ? sid : x))); setSwapIdx(null); toast.success(t("Item swapped", "تعویض شد")) }}>
              <ProductImage p={p} size="sm" className="size-12" /><div className="flex-1 text-sm">{p.name}<div className="text-xs text-ink-400">{p.unit}</div></div><span className="text-sm tabular">{fmtUsd(p.price)}</span></button>) })}</div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
