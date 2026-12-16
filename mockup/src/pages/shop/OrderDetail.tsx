import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import { Camera, Check, Copy, Gift, MapPin, Receipt, Share2, Star, TriangleAlert, Wallet } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { Separator } from "@/components/ui/separator"
import { EmptyState, MapPlaceholder, ProductImage, StatusBadge } from "@/components/commerce"
import { fmtUsd, productById, recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { cn } from "@/lib/utils"
import { Back, Page, H1 } from "./_b/parts"
import { allOrders, linesFor, stepIndex, timelineSteps } from "./_b/data"

const times = ["16 Dec · 09:12", "16 Dec · 09:40", "16 Dec · 10:25", "Today · 14:05", "Today · 16:32"]

function OrderTimeline({ idx, issue, cancelled }: { idx: number; issue: boolean; cancelled: boolean }) {
  const { t, lang } = useApp()
  if (cancelled) return <Alert><AlertTitle>{t("Cancelled", "لغو شد")}</AlertTitle><AlertDescription>{t("Refunded in full to your wallet.", "کل مبلغ به کیف پول برگشت داده شد.")}</AlertDescription></Alert>
  return (
    <ol className="space-y-0">
      {timelineSteps.map((s, i) => {
        const done = i <= idx
        const current = i === idx
        return (
          <li key={s.id} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-xs", done ? "border-brand-600 bg-brand-600 text-white" : "border-line-200 bg-white", current && !issue && i < 4 && "ring-4 ring-brand-50")}>
                {done && <Check className="size-3.5" />}
              </span>
              {i < 4 && <span className={cn("w-0.5 flex-1 min-h-6", i < idx ? "bg-brand-600" : "bg-line-200")} />}
            </div>
            <div className="pb-4">
              <div className={cn("text-sm font-medium", done ? "text-ink-900" : "text-ink-400")}>{lang === "fa" ? s.fa : s.en}</div>
              <div className="text-xs text-ink-400">{done ? times[i] : t("Pending", "در انتظار")}</div>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export default function OrderDetail() {
  const { id } = useParams()
  const { t, lang } = useApp()
  const o = allOrders.find((x) => x.id === id)
  const [problem, setProblem] = useState(false)
  const [kind, setKind] = useState("missing")
  const [rating, setRating] = useState(0)
  const [reported, setReported] = useState(false)
  if (!o) return <Page><Back to="/shop/orders" label={t("Orders", "سفارش‌ها")} /><EmptyState emoji="🔍" title={t("Order not found", "سفارش پیدا نشد")} /></Page>

  const r = recipients.find((x) => o.recipient.startsWith(x.name.split(" ")[0])) ?? recipients[0]
  const lines = linesFor(o)
  const idx = stepIndex(o.status)
  const delivered = o.status === "delivered" || o.status === "issue"
  const link = `snapremote.app/t/${o.id.slice(-5).toLowerCase()}k2`

  return (
    <Page>
      <Back to="/shop/orders" label={t("Orders", "سفارش‌ها")} />
      <H1 sub={`${t("Placed", "ثبت")} ${o.date} · ${o.deliveryDay} · ${o.window}`} action={<StatusBadge status={o.status} />}>{o.id}</H1>

      {o.status === "out_for_delivery" && (
        <Card className="gap-2 overflow-hidden p-0">
          <MapPlaceholder className="h-32 rounded-none border-0" label={t("Reza is 12 min away", "رضا ۱۲ دقیقه تا شما فاصله دارد")} />
          <div className="px-4 pb-3 text-sm text-ink-600">{t("Arriving ~16:30 · the recipient will get a call first.", "حدود ساعت ۱۶:۳۰ · قبل از رسیدن تماس گرفته می‌شود.")}</div>
        </Card>
      )}
      {o.status === "issue" && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>{t("We're sorting out an issue", "در حال رسیدگی به مشکل")}</AlertTitle>
          <AlertDescription>{t("Lamb arrived 18% over budget and one item was missing. Support is on it; any difference is refunded to your wallet.", "گوشت گران‌تر از برآورد بود و یک قلم موجود نبود. پشتیبانی در حال پیگیری است.")}</AlertDescription>
        </Alert>
      )}

      <Card className="p-4"><OrderTimeline idx={idx} issue={o.status === "issue"} cancelled={o.status === "cancelled"} /></Card>

      <Card className="gap-2 p-4">
        <div className="flex items-center gap-3">
          <span className="text-3xl">{r.avatar}</span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{o.recipient}</div>
            <div className="flex items-start gap-1 text-sm text-ink-600"><MapPin className="mt-0.5 size-3.5 shrink-0" />{r.address}, {o.city}</div>
          </div>
        </div>
        {o.gift && (
          <div className="mt-1 rounded-lg bg-saffron-50 p-3 text-sm"><Gift className="me-1 inline size-4 text-saffron-500" />“{o.gift}”</div>
        )}
      </Card>

      <Card className="gap-3 p-4">
        <div className="font-semibold">{t("Items", "اقلام")}</div>
        {lines.map((l) => {
          const p = productById(l.pid)
          return (
            <div key={l.pid} className="flex items-center gap-3">
              <ProductImage p={p} size="sm" className="size-12 shrink-0" />
              <div className="min-w-0 flex-1 text-sm">
                <div className="truncate font-medium">{lang === "fa" ? p.fa : p.name} × {l.qty}</div>
                {l.sub ? <div className="text-xs text-saffron-500">{p.name} → {l.sub}</div> : <div className="text-xs text-ink-400">{p.unit}</div>}
                {l.est && delivered && <div className="text-xs text-brand-600">{t("Estimated", "برآورد")} {fmtUsd(p.price)} → {t("final", "نهایی")} {fmtUsd(l.final ?? p.price)}</div>}
              </div>
              <div className="text-sm tabular">{l.est && !delivered ? "≈ " : ""}{fmtUsd(p.price * l.qty)}</div>
            </div>
          )
        })}
        <Separator />
        <div className="space-y-1 text-sm tabular">
          <div className="flex justify-between"><span className="text-ink-600">{t("Estimated total", "جمع برآوردی")}</span><span>{fmtUsd(o.total)}</span></div>
          {o.status === "delivered" && <>
            <div className="flex justify-between"><span className="text-ink-600">{t("Final total", "جمع نهایی")}</span><span>{fmtUsd(o.total - 1.2)}</span></div>
            <div className="flex items-center justify-between font-medium text-brand-600"><span className="flex items-center gap-1"><Wallet className="size-4" />{t("Settled to your wallet", "تسویه به کیف پول")}</span><Link to="/shop/wallet">+$1.20</Link></div>
          </>}
          {!delivered && <p className="text-xs text-ink-400">{t("Weighed items are estimates; any difference settles to your wallet after delivery.", "اقلام وزنی برآورد هستند؛ اختلاف پس از تحویل به کیف پول برمی‌گردد.")}</p>}
          <div className="flex justify-between text-xs text-ink-400"><span>{t("Paid by", "پرداخت با")}</span><span className="capitalize">{o.rail}</span></div>
        </div>
      </Card>

      {delivered && (
        <Card className="gap-3 p-4">
          <div className="font-semibold">{t("Proof of delivery", "مدرک تحویل")}</div>
          <div className="flex h-44 flex-col items-center justify-center rounded-xl bg-brand-50 text-brand-700">
            <div className="text-6xl">🛍️</div>
            <div className="mt-1 flex items-center gap-1 text-xs"><Camera className="size-3.5" />{t("Photo of delivered bag at the door", "عکس بسته تحویل‌شده")}</div>
          </div>
          <div className="text-sm text-ink-600">{t("Received by", "تحویل گرفته توسط")} <b className="text-ink-900">{o.recipient}</b> · {o.deliveryDay}, 11:24 · {t("signed on screen", "امضای دیجیتال")}</div>
          <Button variant="outline" size="sm" className="self-start" onClick={() => toast(t("Receipt photo", "عکس رسید"), { description: o.vendor ?? "" })}><Receipt />{t("View vendor receipt", "مشاهده رسید فروشنده")}</Button>
          {o.status === "delivered" && (
            <div className="space-y-2 border-t border-line-200 pt-3">
              <div className="text-sm font-medium">{t("Rate this delivery", "به این تحویل امتیاز بدهید")}</div>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} aria-label={`${n}`} onClick={() => { setRating(n); toast.success(t("Thanks for your feedback", "ممنون از بازخورد شما")) }}>
                    <Star className={cn("size-7", n <= rating ? "fill-saffron-500 text-saffron-500" : "text-ink-400")} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => { navigator.clipboard?.writeText(link); toast.success(t("Tracking link copied", "لینک پیگیری کپی شد"), { description: link }) }}><Share2 />{t("Share tracking", "اشتراک لینک")}</Button>
        <Button variant="outline" asChild><Link to={`/t/x7k2m9`}><Copy />{t("Preview recipient page", "صفحه گیرنده")}</Link></Button>
        <Button variant="outline" className={cn(reported && "text-pomegranate-600")} onClick={() => setProblem(true)}><TriangleAlert />{reported ? t("Problem reported", "گزارش ثبت شد") : t("Report a problem", "گزارش مشکل")}</Button>
        <Button asChild><Link to="/shop/help">{t("Get help", "راهنما")}</Link></Button>
      </div>

      <Sheet open={problem} onOpenChange={setProblem}>
        <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{t("Report a problem", "گزارش مشکل")}</SheetTitle>
            <SheetDescription>{o.id}</SheetDescription>
          </SheetHeader>
          <div className="space-y-3 px-4">
            <RadioGroup value={kind} onValueChange={setKind}>
              {[["missing", "Missing item", "قلم موجود نبود"], ["damaged", "Damaged or spoiled", "خراب یا آسیب‌دیده"], ["late", "Delivered late", "تأخیر در تحویل"], ["other", "Something else", "مورد دیگر"]].map(([v, en, fa]) => (
                <label key={v} className="flex items-center gap-2 rounded-lg border border-line-200 p-3 text-sm"><RadioGroupItem value={v} />{t(en, fa)}</label>
              ))}
            </RadioGroup>
            <Textarea placeholder={t("Tell us what happened", "توضیح دهید")} />
            <Button variant="outline" className="w-full" onClick={() => toast(t("Photo attached", "عکس پیوست شد"))}><Camera />{t("Add photo", "افزودن عکس")}</Button>
          </div>
          <SheetFooter>
            <Button onClick={() => { setProblem(false); setReported(true); toast.success(t("Report sent. We reply within 2 hours.", "گزارش ارسال شد. ظرف ۲ ساعت پاسخ می‌دهیم.")) }}>{t("Send report", "ارسال گزارش")}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </Page>
  )
}
