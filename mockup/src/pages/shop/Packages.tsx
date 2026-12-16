import { useState } from "react"
import { Link } from "react-router-dom"
import { Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { plans, fmtUsd, type Plan } from "@/data/mock"
import { useApp } from "@/lib/store"

function PlanCard({ p }: { p: Plan }) {
  const { t } = useApp()
  return (
    <Card className="gap-3 p-4">
      <div className="flex items-start justify-between"><div className="text-4xl">{p.emoji}</div>{p.tag && <Badge className="bg-saffron-500 text-ink-900">{p.tag}</Badge>}</div>
      <div><div className="font-semibold">{p.name}</div><div className="text-xs text-ink-400">Size {p.size} · {p.people} · {p.tier}</div></div>
      <ul className="space-y-1 text-sm text-ink-600"><li className="flex gap-2"><Check className="size-4 text-brand-600" />{p.items} {t("items per delivery", "قلم در هر تحویل")}</li><li className="flex gap-2"><Check className="size-4 text-brand-600" />{t("Skip or pause anytime", "هر زمان توقف یا رد کنید")}</li><li className="flex gap-2"><Check className="size-4 text-brand-600" />{t("Free delivery", "ارسال رایگان")}</li></ul>
      <div className="flex items-end justify-between"><div><span className="text-2xl font-bold tabular">{fmtUsd(p.price)}</span><span className="text-xs text-ink-400"> / {p.weekly ? t("week", "هفته") : t("month", "ماه")}</span></div>
        <Button asChild className="h-10"><Link to={`/shop/packages/${p.id}`}>{t("View plan", "مشاهده")}</Link></Button></div>
    </Card>
  )
}

export default function Packages() {
  const { t } = useApp()
  const [tab, setTab] = useState("weekly")
  const list = (w: boolean) => plans.filter((p) => p.weekly === w)
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4">
      <div><h1 className="text-2xl font-bold">{t("Packages", "بسته‌ها")}</h1><p className="text-sm text-ink-600">{t("Set it once. Your family's basket arrives on schedule.", "یک بار تنظیم کنید؛ سبد خانواده طبق برنامه می‌رسد.")}</p></div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="w-full sm:w-auto"><TabsTrigger value="weekly">{t("Weekly", "هفتگی")}</TabsTrigger><TabsTrigger value="monthly">{t("Monthly & occasion", "ماهانه و مناسبتی")}</TabsTrigger></TabsList>
        <TabsContent value="weekly"><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{list(true).map((p) => <PlanCard key={p.id} p={p} />)}</div></TabsContent>
        <TabsContent value="monthly"><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list(false).map((p) => <PlanCard key={p.id} p={p} />)}</div></TabsContent>
      </Tabs>
      <section>
        <h2 className="mb-2 font-semibold">{t("Compare", "مقایسه")}</h2>
        <div className="overflow-x-auto rounded-xl border border-line-200 bg-white">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="bg-surface-100 text-xs text-ink-600"><tr><th className="p-2 text-start">Plan</th><th className="p-2 text-start">People</th><th className="p-2 text-start">Tier</th><th className="p-2 text-end">Items</th><th className="p-2 text-end">Price</th></tr></thead>
            <tbody>{plans.map((p) => <tr key={p.id} className="border-t border-line-200"><td className="p-2"><Link to={`/shop/packages/${p.id}`} className="text-brand-700">{p.name}</Link></td><td className="p-2">{p.people}</td><td className="p-2">{p.tier}</td><td className="p-2 text-end tabular">{p.items}</td><td className="p-2 text-end tabular">{fmtUsd(p.price)}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">{t("How subscriptions work", "اشتراک چگونه کار می‌کند")}</h2>
        <Accordion type="single" collapsible defaultValue="a">
          {[["a", "Pick a plan and a recipient", "Choose size and tier, then who it is for and which day it should arrive."], ["b", "We charge before each delivery", "Your card is charged 3 days before each delivery. You can skip, pause or swap items up to the cutoff."], ["c", "Estimates are settled after delivery", "Weighed items like fruit and meat are estimated. We refund or charge the small difference."], ["d", "Cancel anytime", "No contract. Cancel from Subscriptions with one tap."]].map(([v, q, a]) => (
            <AccordionItem key={v} value={v}><AccordionTrigger>{q}</AccordionTrigger><AccordionContent className="text-ink-600">{a}</AccordionContent></AccordionItem>
          ))}
        </Accordion>
      </section>
    </div>
  )
}
