import { useState } from "react"
import { Plus, Trash2, Repeat } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ProductImage, QtyStepper } from "@/components/commerce"
import { fmtUsd, productById, products } from "@/data/mock"
import { useApp } from "@/lib/store"
import { boxItems } from "./data"

export function BoxCustomiser({ basePrice, onDelta }: { basePrice: number; onDelta?: (d: number) => void }) {
  const { t, lang } = useApp()
  const [items, setItems] = useState(boxItems)
  const [picker, setPicker] = useState<null | { swap?: string }>(null)
  const total = (list: typeof items) => list.reduce((s, l) => s + productById(l.pid).price * l.qty, 0)
  const delta = total(items) - total(boxItems)
  const update = (next: typeof items) => { setItems(next); onDelta?.(total(next) - total(boxItems)) }
  const choose = (pid: string) => {
    if (picker?.swap) update(items.map((l) => (l.pid === picker.swap ? { ...l, pid } : l)))
    else update(items.some((l) => l.pid === pid) ? items.map((l) => (l.pid === pid ? { ...l, qty: l.qty + 1 } : l)) : [...items, { pid, qty: 1 }])
    toast.success(t("Box updated", "بسته به‌روز شد"))
    setPicker(null)
  }
  return (
    <div className="space-y-2">
      {items.map((l) => {
        const p = productById(l.pid)
        return (
          <div key={l.pid} className="flex items-center gap-2">
            <ProductImage p={p} size="sm" className="size-11 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{lang === "fa" ? p.fa : p.name}</div>
              <div className="text-xs text-ink-400">{p.unit} · {fmtUsd(p.price)}</div>
            </div>
            <QtyStepper size="sm" qty={l.qty} onChange={(q) => update(q <= 0 ? items.filter((x) => x.pid !== l.pid) : items.map((x) => (x.pid === l.pid ? { ...x, qty: q } : x)))} />
            <Button variant="ghost" size="icon-sm" aria-label="Swap" onClick={() => setPicker({ swap: l.pid })}><Repeat /></Button>
            <Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => update(items.filter((x) => x.pid !== l.pid))}><Trash2 className="text-pomegranate-600" /></Button>
          </div>
        )
      })}
      <Button variant="outline" size="sm" onClick={() => setPicker({})}><Plus />{t("Add item", "افزودن قلم")}</Button>
      <div className="flex justify-between border-t border-line-200 pt-2 text-sm tabular">
        <span className="text-ink-600">{t("Box price", "قیمت بسته")}</span>
        <span className="font-semibold">{fmtUsd(basePrice + delta)} {delta !== 0 && <span className={delta > 0 ? "text-pomegranate-600" : "text-brand-600"}>({delta > 0 ? "+" : "−"}{fmtUsd(Math.abs(delta))})</span>}</span>
      </div>
      <Sheet open={!!picker} onOpenChange={(o) => !o && setPicker(null)}>
        <SheetContent side="bottom" className="max-h-[80vh] overflow-y-auto">
          <SheetHeader><SheetTitle>{picker?.swap ? t("Swap with…", "جایگزین کنید با…") : t("Add to box", "افزودن به بسته")}</SheetTitle><SheetDescription>{t("Price difference is shown on the box.", "اختلاف قیمت روی بسته نمایش داده می‌شود.")}</SheetDescription></SheetHeader>
          <div className="grid gap-1 px-4 pb-4">
            {products.filter((p) => p.available !== "out").slice(0, 14).map((p) => (
              <button key={p.id} onClick={() => choose(p.id)} className="flex items-center gap-3 rounded-lg p-2 text-start hover:bg-surface-50">
                <ProductImage p={p} size="sm" className="size-10" />
                <span className="flex-1 text-sm">{lang === "fa" ? p.fa : p.name}</span>
                <span className="text-sm tabular">{fmtUsd(p.price)}</span>
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
