import { Link } from "react-router-dom"
import { CheckCircle2, Copy, Share2, Repeat, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useApp } from "@/lib/store"
import { cn } from "@/lib/utils"

const LINK = "https://snapremote.app/t/x7k2m9"
const orders = [{ id: "SR-10483", who: "Mom (Linda)", day: "Wed 17 Dec · Morning", total: "$31.40" }, { id: "SR-10484", who: "Grandma Dorothy", day: "Thu 18 Dec · Afternoon", total: "$20.70" }]
const timeline = [["Payment confirmed", "Just now", true], ["We arrange with local stores", "Within 3 hours", false], ["Out for delivery", "Wed morning", false], ["Delivered + photo proof", "You and family get a notification", false]] as const

export default function Success() {
  const { t, signedIn } = useApp()
  return (
    <div className="mx-auto max-w-xl space-y-5 p-4">
      <div className="space-y-2 pt-4 text-center">
        <CheckCircle2 className="mx-auto size-16 text-brand-600" />
        <h1 className="text-2xl font-bold">{t("Order confirmed", "سفارش ثبت شد")}</h1>
        <p className="text-sm text-ink-600">{t("A receipt was sent to daniel.b@example.com", "رسید به ایمیل شما ارسال شد")}</p>
      </div>
      <Card className="divide-y divide-line-200 gap-0 p-0">
        {orders.map((o) => (
          <div key={o.id} className="flex items-center gap-3 p-4"><div className="flex-1"><div className="font-semibold tabular">{o.id}</div><div className="text-sm text-ink-600">{o.who}</div><div className="text-xs text-ink-400">{o.day}</div></div><div className="text-end"><div className="font-medium tabular">{o.total}</div><Link className="text-xs text-brand-700" to={`/shop/orders/${o.id}`}>{t("Track", "پیگیری")}</Link></div></div>
        ))}
      </Card>
      <Card className="gap-3 p-4">
        <h2 className="font-semibold">{t("What happens next", "مراحل بعدی")}</h2>
        <ol className="space-y-3">{timeline.map(([a, b, done], i) => (
          <li key={i} className="flex gap-3"><div className={cn("mt-0.5 size-5 shrink-0 rounded-full border-2", done ? "border-brand-600 bg-brand-600" : "border-line-200")} /><div><div className="text-sm font-medium">{a}</div><div className="text-xs text-ink-400">{b}</div></div></li>))}</ol>
      </Card>
      <Card className="gap-3 p-4">
        <h2 className="flex items-center gap-2 font-semibold"><Share2 className="size-4" /> {t("Share tracking with family", "اشتراک لینک پیگیری با خانواده")}</h2>
        <p className="text-xs text-ink-600">{t("They see live status in Farsi. No account needed.", "بدون نیاز به حساب، وضعیت را به فارسی می‌بینند.")}</p>
        <div className="flex gap-2"><Input readOnly value={LINK} className="h-10 font-mono text-xs" /><Button className="h-10" onClick={() => { navigator.clipboard?.writeText(LINK); toast.success(t("Link copied", "کپی شد")) }}><Copy /> {t("Copy", "کپی")}</Button></div>
        <Button asChild variant="outline"><Link to="/t/x7k2m9">{t("Preview what they see", "پیش‌نمایش")}</Link></Button>
      </Card>
      <Card className="gap-2 bg-brand-50 p-4">
        {signedIn ? (<><div className="flex items-center gap-2 font-semibold"><Repeat className="size-4" /> {t("Make it weekly?", "هفتگی شود؟")}</div><p className="text-sm text-ink-600">{t("Turn this into a Family weekly package and never forget.", "این سفارش را به بسته هفتگی تبدیل کنید.")}</p><Button asChild className="h-11"><Link to="/shop/packages">{t("Set up a subscription", "راه‌اندازی اشتراک")}</Link></Button></>)
          : (<><div className="flex items-center gap-2 font-semibold"><UserPlus className="size-4" /> {t("Create an account", "ساخت حساب")}</div><Button asChild className="h-11"><Link to="/shop/signin">{t("Create account", "ساخت حساب")}</Link></Button></>)}
      </Card>
      <div className="flex gap-2"><Button asChild variant="outline" className="h-11 flex-1"><Link to="/shop/orders">{t("My orders", "سفارش‌ها")}</Link></Button><Button asChild className="h-11 flex-1"><Link to="/shop">{t("Keep shopping", "ادامه خرید")}</Link></Button></div>
    </div>
  )
}
