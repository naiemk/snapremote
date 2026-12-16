import { Fragment, useState } from "react"
import { useNavigate } from "react-router-dom"
import { CreditCard, Download, LogOut, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Pill } from "@/components/commerce"
import { LangCurrencySwitcher } from "@/layouts/ShopLayout"
import { buyer } from "@/data/mock"
import { useApp } from "@/lib/store"
import { Field, Page, H1 } from "./_b/parts"

const events = [["Order confirmed", "سفارش تأیید شد"], ["Out for delivery", "در مسیر تحویل"], ["Delivered + photo", "تحویل + عکس"], ["Subscription reminders", "یادآوری اشتراک"]]

export default function Account() {
  const { t, setSignedIn } = useApp()
  const nav = useNavigate()
  const [cards, setCards] = useState(buyer.cards)
  const [add, setAdd] = useState(false)
  const [prefs, setPrefs] = useState<Record<string, boolean>>(() => Object.fromEntries(events.flatMap((_, i) => [[`${i}e`, true], [`${i}w`, i < 3], [`${i}s`, i === 1]])))
  return (
    <Page>
      <H1>{t("Account", "حساب کاربری")}</H1>
      <Card className="gap-3 p-4">
        <div className="flex items-center gap-3">
          <Avatar className="size-12"><AvatarFallback className="bg-brand-50 text-brand-700">AR</AvatarFallback></Avatar>
          <div><div className="font-semibold">{buyer.name}</div><div className="text-sm text-ink-600">{buyer.email} · {buyer.country}</div></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("Name", "نام")}><Input defaultValue={buyer.name} /></Field>
          <Field label={t("Email", "ایمیل")}><Input defaultValue={buyer.email} /></Field>
        </div>
        <div className="flex items-center justify-between"><Button size="sm" onClick={() => toast.success(t("Profile saved", "ذخیره شد"))}>{t("Save profile", "ذخیره")}</Button><LangCurrencySwitcher /></div>
      </Card>

      <Card className="gap-3 p-4">
        <div className="flex items-center justify-between"><div className="font-semibold">{t("Saved cards", "کارت‌های ذخیره‌شده")}</div><Button size="sm" variant="outline" onClick={() => setAdd(true)}><Plus />{t("Add", "افزودن")}</Button></div>
        {cards.map((c) => (
          <div key={c.last4} className="flex items-center gap-3">
            <CreditCard className="size-5 text-ink-600" />
            <div className="flex-1 text-sm"><div className="font-medium">{c.brand} •••• {c.last4}</div><div className="text-xs text-ink-400">{t("Expires", "انقضا")} {c.exp}</div></div>
            {c.default && <Pill tone="good">{t("Default", "پیش‌فرض")}</Pill>}
            <Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => { setCards(cards.filter((x) => x.last4 !== c.last4)); toast(t("Card removed", "کارت حذف شد")) }}><Trash2 className="text-pomegranate-600" /></Button>
          </div>
        ))}
      </Card>

      <Card className="gap-3 p-4">
        <div className="font-semibold">{t("Notifications", "اعلان‌ها")}</div>
        <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 gap-y-3 text-sm">
          <span />{["Email", "WhatsApp", "SMS"].map((h) => <span key={h} className="text-center text-xs text-ink-400">{h}</span>)}
          {events.map(([en, fa], i) => (
            <Fragment key={en}>
              <span>{t(en, fa)}</span>
              {["e", "w", "s"].map((k) => <Checkbox key={k} className="mx-auto" checked={prefs[`${i}${k}`]} onCheckedChange={(v) => setPrefs({ ...prefs, [`${i}${k}`]: !!v })} />)}
            </Fragment>
          ))}
        </div>
      </Card>

      <Card className="gap-2 p-4">
        <div className="font-semibold">{t("Privacy & data", "حریم خصوصی و داده‌ها")}</div>
        <p className="text-xs text-ink-600">{t("We only keep what we need to deliver your orders.", "فقط داده‌های لازم برای تحویل سفارش‌ها نگه‌داری می‌شود.")}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => toast.success(t("Export started. We'll email a link.", "درخواست ثبت شد. لینک ایمیل می‌شود."))}><Download />{t("Export my data", "دریافت داده‌ها")}</Button>
          <Button size="sm" variant="outline" className="text-pomegranate-600" onClick={() => toast(t("We'll email you to confirm deletion", "برای تأیید حذف ایمیل می‌فرستیم"))}>{t("Delete account", "حذف حساب")}</Button>
        </div>
      </Card>

      <Button variant="outline" className="w-full" onClick={() => { setSignedIn(false); nav("/shop/signin") }}><LogOut />{t("Sign out", "خروج")}</Button>

      <Dialog open={add} onOpenChange={setAdd}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("Add card", "افزودن کارت")}</DialogTitle></DialogHeader>
          <Field label={t("Card number", "شماره کارت")}><Input placeholder="4242 4242 4242 4242" inputMode="numeric" /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="MM/YY"><Input placeholder="08/29" /></Field><Field label="CVC"><Input placeholder="123" /></Field></div>
          <DialogFooter><Button onClick={() => { setCards([...cards, { brand: "Visa", last4: "1881", exp: "11/29", default: false }]); setAdd(false); toast.success(t("Card added", "کارت اضافه شد")) }}>{t("Save card", "ذخیره کارت")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
