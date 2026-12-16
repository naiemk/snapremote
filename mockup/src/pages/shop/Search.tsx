import { useState } from "react"
import { Link } from "react-router-dom"
import { Clock, Search as SearchIcon, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { EmptyState, ProductCard, RecipientPicker } from "@/components/commerce"
import { categories, products } from "@/data/mock"
import { useApp } from "@/lib/store"

export default function Search() {
  const { t, lang } = useApp()
  const [q, setQ] = useState("")
  const [recent, setRecent] = useState(["saffron", "برنج", "pomegranate", "tea"])
  const term = q.trim().toLowerCase()
  const res = term ? products.filter((p) => p.name.toLowerCase().includes(term) || p.fa.includes(term) || p.cat.includes(term)) : []
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <RecipientPicker />
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" />
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search products (EN or فارسی)", "جستجوی کالا")} className="h-11 ps-9" />
        {q && <button aria-label="Clear" onClick={() => setQ("")} className="absolute end-3 top-1/2 -translate-y-1/2 text-ink-400"><X className="size-4" /></button>}
      </div>
      {term ? (
        res.length ? (
          <>
            <div className="text-sm text-ink-600">{res.length} {t("results for", "نتیجه برای")} “{q}”</div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{res.map((p) => <ProductCard key={p.id} p={p} />)}</div>
          </>
        ) : (
          <EmptyState emoji="🔎" title={t("No results", "نتیجه‌ای نیست")} body={`Nothing for “${q}”. Can't find it? Request a product and we'll try to source it.`} action={<Button variant="outline" onClick={() => setQ("")}>{t("Clear search", "پاک کردن")}</Button>} />
        )
      ) : (
        <>
          {recent.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-semibold">{t("Recent searches", "جستجوهای اخیر")}</h2><button className="text-xs text-brand-700" onClick={() => setRecent([])}>{t("Clear", "پاک کردن")}</button></div>
              <div className="flex flex-wrap gap-2">{recent.map((r) => <button key={r} onClick={() => setQ(r)} className="flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm ring-1 ring-line-200"><Clock className="size-3 text-ink-400" />{r}</button>)}</div>
            </section>
          )}
          <section>
            <h2 className="mb-2 text-sm font-semibold">{t("Browse categories", "دسته‌بندی‌ها")}</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {categories.map((c) => <Link key={c.id} to={`/shop/c/${c.id}`} className="flex items-center gap-3 rounded-xl p-3 text-sm font-medium" style={{ background: c.tint }}><span className="text-2xl">{c.emoji}</span>{lang === "fa" ? c.fa : c.name}</Link>)}
            </div>
          </section>
          <section>
            <h2 className="mb-2 text-sm font-semibold">{t("Popular right now", "پرطرفدار")}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{products.slice(0, 4).map((p) => <ProductCard key={p.id} p={p} />)}</div>
          </section>
        </>
      )}
    </div>
  )
}
