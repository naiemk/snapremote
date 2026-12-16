import { useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { CreditCard, Pause, Play, SkipForward } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { EmptyState, Pill } from "@/components/commerce"
import { buyer, fmtUsd, recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { Back, Field, H1, Page } from "./_b/parts"
import { BoxCustomiser } from "./_b/BoxCustomiser"
import { subs, upcoming } from "./_b/data"

export default function SubscriptionDetail() {
  const { id } = useParams()
  const { t } = useApp()
  const nav = useNavigate()
  const sub = subs.find((s) => s.id === id)
  const [paused, setPaused] = useState(sub?.status === "paused")
  const [skipped, setSkipped] = useState<string[]>([])
  const [pauseOpen, setPauseOpen] = useState(false)
  const [until, setUntil] = useState<Date | undefined>(new Date(2027, 0, 12))
  const [cancelStep, setCancelStep] = useState<0 | 1 | 2 | 3>(0)
  const [reason, setReason] = useState("expensive")
  const [recipient, setRecipient] = useState(sub?.recipientId ?? "r1")
  const [delta, setDelta] = useState(0)
  if (!sub) return <Page><Back to="/shop/subscriptions" label={t("Subscriptions", "اشتراک‌ها")} /><EmptyState emoji="🔍" title={t("Subscription not found", "اشتراک پیدا نشد")} /></Page>
  const base = sub.price

  return (
    <Page>
      <Back to="/shop/subscriptions" label={t("Subscriptions", "اشتراک‌ها")} />
      <H1 sub={`${sub.freq === "weekly" ? t("Weekly", "هفتگی") : t("Monthly", "ماهانه")} · ${sub.day}`} action={<Pill tone={paused ? "warn" : "good"}>{paused ? t("Paused", "متوقف") : t("Active", "فعال")}</Pill>}>{sub.plan}</H1>

      <Card className="gap-3 p-4">
        <div className="font-semibold">{t("Next box", "بسته بعدی")} · {paused ? t("paused", "متوقف") : sub.next}</div>
        <BoxCustomiser basePrice={base} onDelta={setDelta} />
        {delta !== 0 && <Button size="sm" onClick={() => toast.success(t("Changes apply from the next box", "تغییرات از بسته بعدی اعمال می‌شود"))}>{t("Save box changes", "ذخیره تغییرات")}</Button>}
      </Card>

      <Card className="gap-2 p-4">
        <div className="font-semibold">{t("Upcoming deliveries", "تحویل‌های پیش‌رو")}</div>
        {upcoming.map((d) => {
          const sk = skipped.includes(d)
          return (
            <div key={d} className="flex items-center justify-between border-b border-line-200 py-2 last:border-0">
              <div><div className={`text-sm font-medium ${sk ? "text-ink-400 line-through" : ""}`}>{d}</div><div className="text-xs text-ink-400 tabular">{sk ? t("Skipped · not charged", "رد شد · بدون هزینه") : fmtUsd(base + delta)}</div></div>
              <Button size="sm" variant={sk ? "secondary" : "outline"} disabled={paused} onClick={() => { setSkipped(sk ? skipped.filter((x) => x !== d) : [...skipped, d]); toast(sk ? t("Delivery restored", "بازگردانی شد") : t("Delivery skipped", "این هفته رد شد")) }}><SkipForward />{sk ? t("Unskip", "لغو رد") : t("Skip", "رد کردن")}</Button>
            </div>
          )
        })}
      </Card>

      <Card className="gap-3 p-4">
        <div className="font-semibold">{t("Delivery settings", "تنظیمات تحویل")}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("Day", "روز")}>
            <Select defaultValue="wed"><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{["mon", "tue", "wed", "thu", "fri"].map((d) => <SelectItem key={d} value={d}>{d.toUpperCase()}</SelectItem>)}</SelectContent></Select>
          </Field>
          <Field label={t("Frequency", "تناوب")}>
            <Select defaultValue={sub.freq}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="weekly">{t("Weekly", "هفتگی")}</SelectItem><SelectItem value="biweekly">{t("Every 2 weeks", "دو هفته یکبار")}</SelectItem><SelectItem value="monthly">{t("Monthly", "ماهانه")}</SelectItem></SelectContent></Select>
          </Field>
          <Field label={t("Recipient", "گیرنده")}>
            <Select value={recipient} onValueChange={setRecipient}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{recipients.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent></Select>
          </Field>
        </div>
        <Button variant="outline" size="sm" className="self-start" onClick={() => toast.success(t("Settings saved", "ذخیره شد"))}>{t("Save settings", "ذخیره تنظیمات")}</Button>
      </Card>

      <Card className="flex-row items-center gap-3 p-4">
        <CreditCard className="size-5 text-ink-600" />
        <div className="flex-1 text-sm"><div className="font-medium">{buyer.cards[0].brand} •••• {buyer.cards[0].last4}</div><div className="text-xs text-ink-400">{t("Charged the day before each delivery", "یک روز قبل از هر تحویل کسر می‌شود")}</div></div>
        <Button variant="outline" size="sm" onClick={() => nav("/shop/account")}>{t("Change", "تغییر")}</Button>
      </Card>

      <div className="grid grid-cols-2 gap-2">
        {paused
          ? <Button onClick={() => { setPaused(false); toast.success(t("Subscription resumed", "اشتراک از سر گرفته شد")) }}><Play />{t("Resume", "ادامه")}</Button>
          : <Button variant="outline" onClick={() => setPauseOpen(true)}><Pause />{t("Pause", "توقف")}</Button>}
        <Button variant="outline" className="text-pomegranate-600" onClick={() => setCancelStep(1)}>{t("Cancel subscription", "لغو اشتراک")}</Button>
      </div>

      <Dialog open={pauseOpen} onOpenChange={setPauseOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("Pause until…", "توقف تا…")}</DialogTitle><DialogDescription>{t("No charges while paused. We resume automatically.", "در مدت توقف هزینه‌ای کسر نمی‌شود.")}</DialogDescription></DialogHeader>
          <Calendar mode="single" selected={until} onSelect={setUntil} className="mx-auto" />
          <DialogFooter><Button onClick={() => { setPaused(true); setPauseOpen(false); toast.success(t("Paused", "متوقف شد"), { description: until?.toDateString() }) }}>{t("Pause subscription", "توقف اشتراک")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={cancelStep > 0} onOpenChange={(o) => !o && setCancelStep(0)}>
        <DialogContent>
          {cancelStep === 1 && <>
            <DialogHeader><DialogTitle>{t("Sorry to see you go", "متأسفیم که می‌روید")}</DialogTitle><DialogDescription>{t("What's the main reason?", "دلیل اصلی چیست؟")}</DialogDescription></DialogHeader>
            <RadioGroup value={reason} onValueChange={setReason}>
              {[["expensive", "Too expensive", "گران است"], ["notneeded", "Don't need it every week", "هر هفته لازم نیست"], ["quality", "Quality issues", "مشکل کیفیت"], ["other", "Other", "دیگر"]].map(([v, en, fa]) => <label key={v} className="flex items-center gap-2 rounded-lg border border-line-200 p-3 text-sm"><RadioGroupItem value={v} />{t(en, fa)}</label>)}
            </RadioGroup>
            <DialogFooter><Button variant="outline" onClick={() => setCancelStep(0)}>{t("Keep subscription", "نگه داشتن")}</Button><Button onClick={() => setCancelStep(2)}>{t("Continue", "ادامه")}</Button></DialogFooter>
          </>}
          {cancelStep === 2 && <>
            <DialogHeader><DialogTitle>🎁 {t("Stay and save 15%", "بمانید و ۱۵٪ تخفیف بگیرید")}</DialogTitle><DialogDescription>{t("15% off your next 4 boxes, or switch to every 2 weeks.", "۱۵٪ تخفیف برای ۴ بسته بعدی، یا تغییر به دو هفته یکبار.")}</DialogDescription></DialogHeader>
            <DialogFooter className="gap-2"><Button onClick={() => { setCancelStep(0); toast.success(t("Offer applied. Thank you!", "تخفیف اعمال شد. ممنون!")) }}>{t("Take 15% off", "دریافت تخفیف")}</Button><Button variant="outline" className="text-pomegranate-600" onClick={() => setCancelStep(3)}>{t("Cancel anyway", "لغو کن")}</Button></DialogFooter>
          </>}
          {cancelStep === 3 && <>
            <DialogHeader><DialogTitle>{t("Cancel subscription?", "اشتراک لغو شود؟")}</DialogTitle><DialogDescription>{t("Your next box won't be delivered or charged.", "بسته بعدی ارسال و کسر نمی‌شود.")}</DialogDescription></DialogHeader>
            <DialogFooter><Button variant="outline" onClick={() => setCancelStep(0)}>{t("Back", "بازگشت")}</Button><Button variant="destructive" onClick={() => { setCancelStep(0); toast(t("Subscription cancelled", "اشتراک لغو شد")); nav("/shop/subscriptions") }}>{t("Confirm cancel", "تأیید لغو")}</Button></DialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </Page>
  )
}
