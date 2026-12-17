import { useState } from "react"
import { Check, Gift, Heart, Phone, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet"
import { Logo } from "@/layouts/ShopLayout"
import { productById } from "@/data/mock"
import { cn } from "@/lib/utils"

const steps = [
  ["Order received", "سفارش ثبت شد", "09:12"],
  ["Shopping at the market", "خرید در حال انجام است", "10:25"],
  ["On the way to you", "در مسیر رسیدن به شماست", "14:05"],
  ["Delivered", "تحویل داده شد", "—"],
]
const items = [["p1", 2], ["p27", 1], ["p20", 1], ["p21", 2], ["p15", 1]] as const
const num = (s: string | number, fa: boolean) => (fa ? String(s).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d]) : String(s))

export default function Track() {
  const [fa, setFa] = useState(true)
  const [received, setReceived] = useState(false)
  const [problem, setProblem] = useState(false)
  const [thanks, setThanks] = useState("")
  const cur = received ? 3 : 2
  const t = (en: string, f: string) => (fa ? f : en)
  return (
    <div translate="no" dir={fa ? "rtl" : "ltr"} className={cn("min-h-screen bg-surface-50 pb-10", fa && "font-fa")}>
      <header className="flex items-center justify-between border-b border-line-200 bg-white px-4 py-3">
        <Logo />
        <Button variant="outline" size="sm" onClick={() => setFa(!fa)}>{fa ? "English" : "فارسی"}</Button>
      </header>
      <main className="mx-auto max-w-md space-y-4 p-4">
        <div className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-700 p-5 text-white">
          <Gift className="size-7" />
          <h1 className="mt-2 text-xl font-bold">{t("A gift from Ali in Canada", "هدیه‌ای از علی از کانادا")}</h1>
          <p className="text-sm text-white/85">{t("Ali sent groceries to your home.", "علی برای شما خواربار فرستاده است.")}</p>
        </div>

        <Card className="gap-1 p-4">
          <div className="text-sm text-ink-600">{t("Delivery window", "بازه تحویل")}</div>
          <div className="text-lg font-semibold">{t("Today, 16:00 – 18:00", `امروز، ${num("16:00", true)} تا ${num("18:00", true)}`)}</div>
          <div className="text-sm text-brand-700">{received ? t("Thank you for confirming", "ممنون از تأیید شما") : t("The courier will call you before arriving.", "پیک قبل از رسیدن با شما تماس می‌گیرد.")}</div>
        </Card>

        <Card className="p-4">
          <ol>
            {steps.map(([en, f, time], i) => (
              <li key={en} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span className={cn("flex size-6 items-center justify-center rounded-full border-2", i <= cur ? "border-brand-600 bg-brand-600 text-white" : "border-line-200 bg-white")}>{i <= cur && <Check className="size-3.5" />}</span>
                  {i < 3 && <span className={cn("min-h-6 w-0.5 flex-1", i < cur ? "bg-brand-600" : "bg-line-200")} />}
                </div>
                <div className="pb-4"><div className={cn("text-sm font-medium", i > cur && "text-ink-400")}>{t(en, f)}</div><div className="text-xs text-ink-400">{i === 3 && received ? num("16:40", fa) : i <= cur && i < 3 ? num(time, fa) : ""}</div></div>
              </li>
            ))}
          </ol>
        </Card>

        <Card className="gap-1 border-saffron-500/40 bg-saffron-50 p-4">
          <div className="flex items-center gap-1.5 text-xs text-ink-600"><Heart className="size-3.5 text-pomegranate-600" />{t("Message from Ali", "پیام علی")}</div>
          <p className="text-base">{t("Happy Birthday Mom! Wish I was there. ❤️", "تولدت مبارک مامان جان! کاش پیشتون بودم. ❤️")}</p>
        </Card>

        <Card className="gap-2 p-4">
          <div className="font-semibold">{t("What's in the bag", "داخل بسته چیست")}</div>
          {items.map(([pid, q]) => { const p = productById(pid); return <div key={pid} className="flex items-center gap-2 text-sm"><span className="text-xl">{p.emoji}</span><span className="flex-1">{fa ? p.fa : p.name}</span><span className="text-ink-600">× {num(q, fa)}</span></div> })}
        </Card>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => toast(t("Calling the courier…", "در حال تماس با پیک…"))}><Phone />{t("Call courier", "تماس با پیک")}</Button>
          <Button variant="outline" onClick={() => setProblem(true)}><TriangleAlert />{t("Report problem", "گزارش مشکل")}</Button>
        </div>
        <Button className="h-11 w-full" disabled={received} onClick={() => { setReceived(true); toast.success(t("Thanks! Confirmed.", "ممنون! تأیید شد.")) }}>{received ? t("Received ✓", "دریافت شد ✓") : t("I received it", "دریافت کردم")}</Button>

        <Card className="gap-2 p-4">
          <div className="font-semibold">{t("Say thanks to Ali", "از علی تشکر کنید")}</div>
          <Textarea rows={2} value={thanks} onChange={(e) => setThanks(e.target.value)} placeholder={t("Write a message…", "پیامی بنویسید…")} />
          <Button variant="secondary" onClick={() => { toast.success(t("Message sent to Ali", "پیام برای علی ارسال شد")); setThanks("") }}>{t("Send", "ارسال")}</Button>
        </Card>
      </main>
      <Sheet open={problem} onOpenChange={setProblem}>
        <SheetContent side="bottom" dir={fa ? "rtl" : "ltr"} className={fa ? "font-fa" : ""}>
          <SheetHeader><SheetTitle>{t("What's wrong?", "مشکل چیست؟")}</SheetTitle></SheetHeader>
          <div className="space-y-2 px-4">
            {[["Item missing", "قلمی کم است"], ["Item damaged", "خراب است"], ["Courier not arrived", "پیک نیامده"]].map(([en, f]) => <Button key={en} variant="outline" className="w-full justify-start" onClick={() => { setProblem(false); toast.success(t("Reported. Support will call you.", "ثبت شد. پشتیبانی تماس می‌گیرد.")) }}>{t(en, f)}</Button>)}
          </div>
          <SheetFooter />
        </SheetContent>
      </Sheet>
    </div>
  )
}
