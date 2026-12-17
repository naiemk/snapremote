import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { Clock, Gift } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Pill, ProductCard } from "@/components/commerce"
import { fmtUsd, plans, products, recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { cn } from "@/lib/utils"
import { Page } from "./_b/parts"

const cards = [
  ["🍉", "Longest night", "شب یلدا مبارک", "May your night be long and sweet.", "#3b1d4a"],
  ["🔴", "Pomegranate", "دانه‌های انار", "Wishing you a night full of warmth.", "#7a1f2b"],
  ["📖", "Hafez", "فال حافظ", "A night of poetry and family.", "#1d2f4a"],
] as const

export default function Occasion() {
  const { t, add } = useApp()
  const nav = useNavigate()
  const winter = plans.filter((p) => p.tier === "Occasion" || p.id === "k3")
  const [sel, setSel] = useState<string[]>(["r1"])
  const [card, setCard] = useState(0)
  const [pkg, setPkg] = useState(winter[0].id)
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id])
  const price = plans.find((p) => p.id === pkg)!.price
  const addAll = () => {
    sel.forEach((rid) => ["p27", "p1", "p20", "p21"].forEach((pid) => add(pid, 1, rid)))
    toast.success(t(`Holiday feast box added for ${sel.length} recipient(s)`, `بسته شب یلدا برای ${sel.length} گیرنده اضافه شد`))
    nav("/shop/cart")
  }
  return (
    <div className="pb-24">
      <section className="relative overflow-hidden px-4 py-10 text-center text-white" style={{ background: "linear-gradient(160deg,#1b1233,#4a1530 70%,#7a1f2b)" }}>
        <div className="text-6xl">🍉🔴🌙</div>
        <h1 className="mt-3 text-3xl font-bold">{t("Holiday Feast", "شب یلدا")}</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-white/80">{t("Send the longest night to the people you miss: watermelon, pomegranates and nuts at their door.", "بلندترین شب را برای عزیزانتان بفرستید: هندوانه، انار و آجیل دم در.")}</p>
        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-saffron-500 px-3 py-1 text-sm font-medium text-ink-900"><Clock className="size-4" />{t("Order by Thu 18 Dec for 21 Dec delivery", "تا پنجشنبه ۲۷ آذر سفارش دهید")}</div>
      </section>
      <Page narrow={false}>
        <div className="font-semibold">{t("Holiday feast boxes", "بسته‌های شب یلدا")}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {winter.map((p) => (
            <Card key={p.id} onClick={() => setPkg(p.id)} className={cn("cursor-pointer flex-row items-center gap-3 p-4", pkg === p.id && "ring-2 ring-pomegranate-600")}>
              <span className="text-4xl">{p.emoji}</span>
              <div className="flex-1"><div className="font-semibold">{p.name}</div><div className="text-xs text-ink-600">{p.items} {t("items", "قلم")}</div></div>
              <div className="font-semibold tabular">{fmtUsd(p.price)}</div>
            </Card>
          ))}
        </div>

        <div className="font-semibold">{t("Send to", "ارسال به")}</div>
        <Card className="gap-2 p-3">
          {recipients.map((r) => (
            <label key={r.id} className="flex items-center gap-3 py-1 text-sm"><Checkbox checked={sel.includes(r.id)} onCheckedChange={() => toggle(r.id)} /><span className="text-xl">{r.avatar}</span><span className="flex-1">{r.name}</span><span className="text-xs text-ink-400">{r.city}</span></label>
          ))}
        </Card>

        <div className="font-semibold">{t("Gift card", "کارت هدیه")}</div>
        <div className="grid grid-cols-3 gap-2">
          {cards.map(([e, n, fa, , bg], i) => (
            <button key={n} onClick={() => setCard(i)} className={cn("rounded-xl p-3 text-center text-white", card === i && "ring-2 ring-saffron-500 ring-offset-2")} style={{ background: bg }}>
              <div className="text-2xl">{e}</div><div className="font-fa mt-1 text-xs">{fa}</div><div className="text-[10px] text-white/70">{n}</div>
            </button>
          ))}
        </div>
        <p className="flex items-center gap-1.5 text-sm text-ink-600"><Gift className="size-4" />“{cards[card][3]}”</p>

        <div className="flex items-center justify-between pt-2"><div className="font-semibold">{t("Holiday favorites", "پیشنهاد یلدا")}</div><Pill tone="warn">{t("Limited", "محدود")}</Pill></div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{products.filter((p) => ["p27", "p1", "p20", "p21"].includes(p.id)).map((p) => <ProductCard key={p.id} p={p} />)}</div>
      </Page>
      <div className="fixed inset-x-0 bottom-16 z-30 border-t border-line-200 bg-white p-3 md:bottom-0">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <div className="flex-1 text-sm"><div className="font-semibold tabular">{fmtUsd(price * sel.length)}</div><div className="text-xs text-ink-400">{sel.length} {t("recipients", "گیرنده")}</div></div>
          <Button disabled={!sel.length} onClick={addAll} className="bg-pomegranate-600 text-white">{t("Add to cart", "افزودن به سبد")}</Button>
        </div>
      </div>
    </div>
  )
}
