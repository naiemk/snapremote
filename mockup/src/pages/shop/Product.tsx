import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import { Info, Star, Truck } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PriceTag, ProductCard, ProductImage, QtyStepper } from "@/components/commerce"
import { categories, fmtUsd, productById, products, recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { EST_NOTE_EN, EST_NOTE_FA, nextDay } from "./_a/shared"
import { Badge } from "@/components/ui/badge"

export default function Product() {
  const { id = "p1" } = useParams()
  const p = productById(id)
  const { t, lang, activeRecipientId, setActiveRecipientId, setQty, qtyOf } = useApp()
  const [qty, setQ] = useState(1)
  const [sub, setSub] = useState("best")
  const cat = categories.find((c) => c.id === p.cat)
  const related = products.filter((x) => x.cat === p.cat && x.id !== p.id).concat(products.filter((x) => x.cat !== p.cat)).slice(0, 4)
  const out = p.available === "out"
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4">
      <div className="text-xs text-ink-400"><Link to="/shop">Home</Link> / <Link to={`/shop/c/${p.cat}`}>{lang === "fa" ? cat?.fa : cat?.name}</Link></div>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="relative"><ProductImage p={p} size="lg" className="w-full" />{p.badge && <Badge className="absolute start-3 top-3 bg-saffron-500 text-ink-900">{p.badge}</Badge>}</div>
        <div className="space-y-4">
          <div>
            <h1 className="text-2xl font-semibold">{lang === "fa" ? p.fa : p.name}</h1>
            <div className="text-lg text-ink-600" dir={lang === "fa" ? "ltr" : "rtl"}>{lang === "fa" ? p.name : p.fa}</div>
            <div className="mt-1 flex items-center gap-2 text-sm text-ink-400"><Star className="size-4 fill-saffron-500 text-saffron-500" />{p.rating} · {p.unit}</div>
          </div>
          <PriceTag usd={p.price} was={p.was} weighed={p.weighed} className="text-2xl" />
          {p.weighed && (
            <Alert><Info /><AlertDescription>{t(EST_NOTE_EN, EST_NOTE_FA)}</AlertDescription></Alert>
          )}
          {p.available === "limited" && <div className="text-sm text-pomegranate-600">{t("Limited stock in Austin, TX today.", "موجودی محدود")}</div>}
          <div className="space-y-1.5">
            <Label>{t("Who is it for?", "برای چه کسی؟")}</Label>
            <Select value={activeRecipientId} onValueChange={setActiveRecipientId}>
              <SelectTrigger className="h-11 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{recipients.map((r) => <SelectItem key={r.id} value={r.id}>{r.avatar} {r.name} · {r.city}</SelectItem>)}</SelectContent>
            </Select>
            <div className="flex items-center gap-1 text-xs text-ink-600"><Truck className="size-3.5" /> {t("Next delivery", "تحویل بعدی")}: {nextDay(activeRecipientId)}</div>
          </div>
          <div className="space-y-1.5">
            <Label>{t("If it's unavailable", "اگر موجود نبود")}</Label>
            <RadioGroup value={sub} onValueChange={setSub} className="gap-2">
              {[["best", "Substitute the best match", "بهترین جایگزین"], ["ask", "Ask me first", "اول از من بپرسید"], ["refund", "Refund this item", "بازپرداخت"]].map(([v, en, fa]) => (
                <div key={v} className="flex items-center gap-2"><RadioGroupItem value={v} id={"sub-" + v} /><Label htmlFor={"sub-" + v} className="font-normal">{t(en, fa)}</Label></div>
              ))}
            </RadioGroup>
          </div>
          <div className="flex items-center gap-3">
            <QtyStepper qty={qty} onChange={(n) => setQ(Math.max(1, n))} />
            <Button className="h-11 flex-1" disabled={out} onClick={() => { setQty(p.id, activeRecipientId, qtyOf(p.id) + qty); toast.success(t("Added to cart", "به سبد اضافه شد"), { description: `${qty} × ${p.name} · ${fmtUsd(p.price * qty)}` }) }}>
              {out ? t("Out of stock", "ناموجود") : `${t("Add to cart", "افزودن به سبد")} · ${fmtUsd(p.price * qty)}`}
            </Button>
          </div>
        </div>
      </div>
      <section className="space-y-2">
        <h2 className="font-semibold">{t("About this item", "درباره این کالا")}</h2>
        <p className="text-sm text-ink-600">{p.name} ({p.unit}) is sourced the same day from a trusted local vendor in the recipient's area. Our fulfiller picks it personally, so freshness is checked before delivery, and you receive a photo as proof.</p>
      </section>
      <section>
        <h2 className="mb-3 font-semibold">{t("You may also like", "شاید بپسندید")}</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{related.map((x) => <ProductCard key={x.id} p={x} />)}</div>
      </section>
    </div>
  )
}
