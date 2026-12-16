import { useMemo, useState } from "react"
import { Link, useParams } from "react-router-dom"
import { SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Drawer, DrawerContent, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger, DrawerClose } from "@/components/ui/drawer"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { EmptyState, ProductCard, RecipientPicker } from "@/components/commerce"
import { categories, products } from "@/data/mock"
import { useApp } from "@/lib/store"
import { cn } from "@/lib/utils"

const chipsFor: Record<string, string[]> = {
  fruit: ["Citrus", "Seasonal", "Tropical"], veg: ["Sabzi", "Salad", "Cooking"], meat: ["Chicken", "Lamb", "Beef"], dairy: ["Milk", "Cheese", "Eggs"],
}

function Filters({ sort, setSort, inStock, setInStock, weighedOnly, setWeighed }: { sort: string; setSort: (s: string) => void; inStock: boolean; setInStock: (b: boolean) => void; weighedOnly: boolean; setWeighed: (b: boolean) => void }) {
  const { t } = useApp()
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-2 text-sm font-medium">{t("Sort by", "مرتب‌سازی")}</div>
        <RadioGroup value={sort} onValueChange={setSort}>
          {[["pop", "Popular"], ["lo", "Price: low to high"], ["hi", "Price: high to low"], ["rate", "Top rated"]].map(([v, l]) => (
            <div key={v} className="flex items-center gap-2"><RadioGroupItem value={v} id={"s-" + v} /><Label htmlFor={"s-" + v}>{l}</Label></div>
          ))}
        </RadioGroup>
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-2"><Checkbox id="stk" checked={inStock} onCheckedChange={(v) => setInStock(!!v)} /><Label htmlFor="stk">{t("In stock only", "فقط موجود")}</Label></div>
        <div className="flex items-center gap-2"><Checkbox id="wgh" checked={weighedOnly} onCheckedChange={(v) => setWeighed(!!v)} /><Label htmlFor="wgh">{t("Sold by weight", "فروش وزنی")}</Label></div>
      </div>
    </div>
  )
}

export default function Category() {
  const { id = "fruit" } = useParams()
  const { t, lang } = useApp()
  const cat = categories.find((c) => c.id === id) ?? categories[0]
  const [sort, setSort] = useState("pop")
  const [chip, setChip] = useState<string | null>(null)
  const [inStock, setInStock] = useState(false)
  const [weighedOnly, setWeighed] = useState(false)
  const list = useMemo(() => {
    let l = products.filter((p) => p.cat === cat.id)
    if (chip) l = l.filter((_, i) => (chipsFor[cat.id] ?? []).indexOf(chip) % 2 === i % 2)
    if (inStock) l = l.filter((p) => p.available !== "out")
    if (weighedOnly) l = l.filter((p) => p.weighed)
    return [...l].sort((a, b) => (sort === "lo" ? a.price - b.price : sort === "hi" ? b.price - a.price : sort === "rate" ? (b.rating ?? 0) - (a.rating ?? 0) : 0))
  }, [cat.id, chip, inStock, weighedOnly, sort])
  const chips = chipsFor[cat.id] ?? ["Popular", "New", "On offer"]
  const fp = { sort, setSort, inStock, setInStock, weighedOnly, setWeighed }
  return (
    <div className="mx-auto max-w-6xl space-y-3 p-4">
      <RecipientPicker />
      <div className="flex items-center gap-3">
        <div className="flex size-12 items-center justify-center rounded-xl text-2xl" style={{ background: cat.tint }}>{cat.emoji}</div>
        <div className="flex-1"><h1 className="text-xl font-semibold">{lang === "fa" ? cat.fa : cat.name}</h1><p className="text-xs text-ink-400">{list.length} {t("products", "کالا")}</p></div>
        <Drawer>
          <DrawerTrigger asChild><Button variant="outline" className="h-10 md:hidden"><SlidersHorizontal /> {t("Filters", "فیلتر")}</Button></DrawerTrigger>
          <DrawerContent>
            <DrawerHeader><DrawerTitle>{t("Filters", "فیلتر")}</DrawerTitle></DrawerHeader>
            <div className="px-4"><Filters {...fp} /></div>
            <DrawerFooter><DrawerClose asChild><Button className="h-11">{t("Show", "نمایش")} {list.length} {t("products", "کالا")}</Button></DrawerClose></DrawerFooter>
          </DrawerContent>
        </Drawer>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {[null, ...chips].map((c) => (
          <button key={c ?? "all"} onClick={() => setChip(c)} className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", chip === c ? "border-brand-600 bg-brand-600 text-white" : "border-line-200 bg-white text-ink-600")}>{c ?? t("All", "همه")}</button>
        ))}
      </div>
      <div className="flex gap-6">
        <aside className="hidden w-56 shrink-0 md:block"><Filters {...fp} /></aside>
        <div className="flex-1">
          {list.length === 0 ? (
            <EmptyState emoji="🔎" title={t("Nothing matches", "موردی یافت نشد")} body="Try removing a filter." action={<Button variant="outline" onClick={() => { setChip(null); setInStock(false); setWeighed(false) }}>{t("Clear filters", "پاک کردن فیلترها")}</Button>} />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{list.map((p) => <ProductCard key={p.id} p={p} />)}</div>
          )}
          <div className="mt-6 flex flex-wrap gap-2 text-sm">{categories.filter((c) => c.id !== cat.id).slice(0, 5).map((c) => <Link key={c.id} to={`/shop/c/${c.id}`} className="rounded-full bg-white px-3 py-1 text-ink-600 ring-1 ring-line-200">{c.emoji} {lang === "fa" ? c.fa : c.name}</Link>)}</div>
        </div>
      </div>
    </div>
  )
}
