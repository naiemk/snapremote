import { Link, useNavigate } from "react-router-dom"
import { Info, MoveRight, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { EmptyState, ProductImage, QtyStepper } from "@/components/commerce"
import { fmtUsd, productById, recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { DayChip, EST_NOTE_EN, EST_NOTE_FA, GiftChip, groupCart, nextDay } from "./_a/shared"

export default function Cart() {
  const { cart, setQty, clear, t, lang } = useApp()
  const nav = useNavigate()
  if (!cart.length)
    return <div className="mx-auto max-w-md p-4"><EmptyState emoji="🧺" title={t("Your cart is empty", "سبد شما خالی است")} body="Add groceries for someone you love." action={<Button asChild className="h-11"><Link to="/shop">{t("Start shopping", "شروع خرید")}</Link></Button>} /></div>
  const groups = groupCart(cart)
  const sub = groups.reduce((s, g) => s + g.subtotal, 0)
  const fees = groups.reduce((s, g) => s + g.fee, 0)
  const total = sub + fees
  const move = (pid: string, from: string, to: string, qty: number) => {
    setQty(pid, from, 0)
    const ex = cart.find((l) => l.productId === pid && l.recipientId === to)?.qty ?? 0
    setQty(pid, to, ex + qty)
    toast.success(t("Moved", "منتقل شد"), { description: recipients.find((r) => r.id === to)?.name })
  }
  return (
    <div className="mx-auto grid max-w-5xl gap-5 p-4 md:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">{t("Cart", "سبد خرید")}</h1><Button variant="ghost" size="sm" onClick={() => { clear(); toast("Cart cleared") }}><Trash2 /> {t("Clear", "پاک کردن")}</Button></div>
        {groups.map((g, gi) => (
          <Card key={g.recipient.id} className="gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-2xl">{g.recipient.avatar}</span>
              <div className="flex-1"><div className="font-semibold">{t("Delivery", "تحویل")} {gi + 1}: {lang === "fa" ? g.recipient.fa : g.recipient.name}</div><div className="text-xs text-ink-400">{g.recipient.district}, {g.recipient.city}</div></div>
              <DayChip>{nextDay(g.recipient.id)}</DayChip><GiftChip on={g.recipient.id === "r1"} />
            </div>
            <Separator />
            {g.lines.map((l) => { const p = productById(l.productId); return (
              <div key={l.productId} className="flex items-center gap-3">
                <Link to={`/shop/p/${p.id}`}><ProductImage p={p} size="sm" className="size-14" /></Link>
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{lang === "fa" ? p.fa : p.name}</div><div className="text-xs text-ink-400">{p.unit} · {p.weighed ? "≈ " : ""}{fmtUsd(p.price)}</div>
                  <DropdownMenu><DropdownMenuTrigger asChild><button className="mt-0.5 flex items-center gap-1 text-xs text-brand-700"><MoveRight className="size-3 rtl:rotate-180" />{t("Move to…", "انتقال به…")}</button></DropdownMenuTrigger>
                    <DropdownMenuContent>{recipients.filter((r) => r.id !== l.recipientId).map((r) => <DropdownMenuItem key={r.id} onClick={() => move(l.productId, l.recipientId, r.id, l.qty)}>{r.avatar} {r.name}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu></div>
                <div className="text-end"><QtyStepper size="sm" qty={l.qty} onChange={(n) => setQty(l.productId, l.recipientId, n)} /><div className="mt-1 text-sm font-medium tabular">{fmtUsd(p.price * l.qty)}</div></div>
              </div>) })}
            <Separator />
            <div className="space-y-0.5 text-sm"><div className="flex justify-between"><span className="text-ink-600">{t("Subtotal", "جمع")}{g.weighed ? " (est.)" : ""}</span><span className="tabular">{fmtUsd(g.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-ink-600">{t("Delivery fee", "هزینه ارسال")}{g.fee === 0 && " · free over $60"}</span><span className="tabular">{g.fee ? fmtUsd(g.fee) : "$0.00"}</span></div></div>
            {g.subtotal < 60 && <div className="text-xs text-saffron-500">{t("Add", "افزودن")} {fmtUsd(60 - g.subtotal)} {t("more for free delivery", "برای ارسال رایگان")}</div>}
          </Card>
        ))}
        <Alert><Info /><AlertDescription>{t(EST_NOTE_EN, EST_NOTE_FA)}</AlertDescription></Alert>
      </div>
      <Card className="h-fit gap-3 p-4 md:sticky md:top-20">
        <h2 className="font-semibold">{t("Order summary", "خلاصه سفارش")}</h2>
        <div className="space-y-1 text-sm"><div className="flex justify-between"><span className="text-ink-600">{groups.length} {t("deliveries", "تحویل")}</span><span className="tabular">{fmtUsd(sub)}</span></div><div className="flex justify-between"><span className="text-ink-600">{t("Delivery fees", "هزینه ارسال")}</span><span className="tabular">{fmtUsd(fees)}</span></div></div>
        <Separator />
        <div className="flex justify-between text-lg font-semibold"><span>{t("Total (USD)", "جمع کل (دلار)")}</span><span className="tabular">{fmtUsd(total)}</span></div>
        <Button className="h-12 text-base" onClick={() => nav("/shop/checkout")}>{t("Checkout", "پرداخت")}</Button>
        <Button variant="ghost" asChild><Link to="/shop">{t("Continue shopping", "ادامه خرید")}</Link></Button>
      </Card>
    </div>
  )
}
