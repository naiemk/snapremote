import { useMemo, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Check, CreditCard, Bitcoin, Wallet, Eye, EyeOff, MapPin, Pencil } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Separator } from "@/components/ui/separator"
import { EmptyState } from "@/components/commerce"
import { buyer, fmtUsd, productById } from "@/data/mock"
import { useApp } from "@/lib/store"
import { cn } from "@/lib/utils"
import { DeliveryDayPicker, GiftChip, daysFor, groupCart } from "./_a/shared"
import { CardPanel, CryptoPanel, ThreeDSDialogBody, WalletPanel, type Rail } from "./_a/Payment"

const STEPS = [["Deliveries", "تحویل‌ها"], ["Gift card", "کارت هدیه"], ["Payment", "پرداخت"], ["Review", "بازبینی"]]

export default function Checkout() {
  const { cart, clear, t, lang } = useApp()
  const nav = useNavigate()
  const groups = useMemo(() => groupCart(cart), [cart])
  const [step, setStep] = useState(0)
  const [days, setDays] = useState<Record<string, string>>({})
  const [wins, setWins] = useState<Record<string, string>>({})
  const [msgs, setMsgs] = useState<Record<string, string>>({ r1: "Happy Birthday Mom! Thinking of you ❤️" })
  const [msgLang, setMsgLang] = useState<Record<string, string>>({})
  const [hidePrices, setHide] = useState(true)
  const [rail, setRail] = useState<Rail>("card")
  const [useWallet, setUseWallet] = useState(false)
  const [cryptoPaid, setCryptoPaid] = useState(false)
  const [tds, setTds] = useState(false)
  const [giftIdx, setGiftIdx] = useState(0)
  if (!groups.length) return <div className="p-4"><EmptyState emoji="🧺" title="Nothing to check out" action={<Button asChild><Link to="/shop">Shop</Link></Button>} /></div>

  const sub = groups.reduce((s, g) => s + g.subtotal + g.fee, 0)
  const credit = useWallet ? Math.min(buyer.wallet, sub) : 0
  const due = sub - credit
  const dayOf = (rid: string, city: string) => days[rid] ?? daysFor(city)[0].id
  const winOf = (rid: string, city: string) => wins[rid] ?? (city === "Dallas, TX" ? "Afternoon 2–6pm" : "Morning 9–12")
  const gi = Math.min(giftIdx, groups.length - 1)
  const gr = groups[gi].recipient
  const pay = () => {
    if (due > 0 && rail === "card") return setTds(true)
    if (due > 0 && rail === "crypto" && !cryptoPaid) return toast.error(t("Send the crypto payment and tap “I've paid” first", "ابتدا پرداخت رمزارز را انجام دهید"))
    finish()
  }
  const finish = () => { setTds(false); toast.success(t("Payment successful", "پرداخت موفق")); clear(); nav("/shop/checkout/success") }
  const next = () => setStep((s) => Math.min(3, s + 1))

  return (
    <div className="mx-auto grid max-w-5xl gap-5 p-4 md:grid-cols-[1fr_300px]">
      <div className="min-w-0 space-y-4">
        <ol className="flex items-center gap-1 text-xs">
          {STEPS.map(([en, fa], i) => (
            <li key={en} className="flex flex-1 items-center gap-1">
              <button disabled={i > step} onClick={() => setStep(i)} className={cn("flex items-center gap-1.5 rounded-full px-2 py-1", i === step ? "bg-brand-600 text-white" : i < step ? "bg-brand-50 text-brand-700" : "bg-surface-100 text-ink-400")}>
                <span className="flex size-4 items-center justify-center rounded-full bg-white/30 text-[10px]">{i < step ? <Check className="size-3" /> : i + 1}</span><span className={i === step ? "" : "hidden sm:inline"}>{t(en, fa)}</span>
              </button>
              {i < 3 && <div className="h-px flex-1 bg-line-200" />}
            </li>
          ))}
        </ol>

        {step === 0 && groups.map((g, i) => (
          <Card key={g.recipient.id} className="gap-3 p-4">
            <div className="flex items-center gap-2"><span className="text-2xl">{g.recipient.avatar}</span><div className="flex-1"><div className="font-semibold">{t("Delivery", "تحویل")} {i + 1}: {g.recipient.name}</div><div className="text-xs text-ink-400">{g.lines.length} {t("products", "کالا")} · {fmtUsd(g.subtotal)}</div></div></div>
            <div className="flex items-start gap-2 rounded-lg bg-surface-100 p-3 text-sm"><MapPin className="mt-0.5 size-4 text-brand-600" /><div className="flex-1">{g.recipient.address}<div className="text-xs text-ink-400">{g.recipient.phone}</div></div><Button asChild variant="ghost" size="sm"><Link to={`/shop/recipients/${g.recipient.id}`}><Pencil /> {t("Edit", "ویرایش")}</Link></Button></div>
            <DeliveryDayPicker city={g.recipient.city} day={dayOf(g.recipient.id, g.recipient.city)} window={winOf(g.recipient.id, g.recipient.city)} onDay={(d) => setDays((s) => ({ ...s, [g.recipient.id]: d }))} onWindow={(w) => setWins((s) => ({ ...s, [g.recipient.id]: w }))} />
          </Card>
        ))}

        {step === 1 && (
          <>
            <div className="flex gap-2 overflow-x-auto">{groups.map((g, i) => <button key={g.recipient.id} onClick={() => setGiftIdx(i)} className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", i === gi ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line-200 bg-white")}>{g.recipient.avatar} {g.recipient.name.split(" (")[0]}</button>)}</div>
            <Card className="gap-3 p-4">
              <div className="flex items-center justify-between"><Label>{t("Message for", "پیام برای")} {gr.name}</Label><GiftChip on={!!msgs[gr.id]} /></div>
              <ToggleGroup type="single" variant="outline" size="sm" value={msgLang[gr.id] ?? "en"} onValueChange={(v) => v && setMsgLang((s) => ({ ...s, [gr.id]: v }))}><ToggleGroupItem value="en">English</ToggleGroupItem><ToggleGroupItem value="fa">فارسی</ToggleGroupItem></ToggleGroup>
              <Textarea rows={4} maxLength={240} dir={msgLang[gr.id] === "fa" ? "rtl" : "ltr"} value={msgs[gr.id] ?? ""} onChange={(e) => setMsgs((s) => ({ ...s, [gr.id]: e.target.value }))} placeholder={msgLang[gr.id] === "fa" ? "پیام شما…" : "Write something from the heart…"} />
              <div className="flex gap-2 text-xs"><button className="rounded-full bg-surface-100 px-2 py-1" onClick={() => setMsgs((s) => ({ ...s, [gr.id]: "عیدت مبارک! دلم برات تنگ شده ❤️" }))}>Suggest FA</button><button className="rounded-full bg-surface-100 px-2 py-1" onClick={() => setMsgs((s) => ({ ...s, [gr.id]: "Thinking of you. Enjoy!" }))}>Suggest EN</button><span className="ms-auto text-ink-400">{(msgs[gr.id] ?? "").length}/240</span></div>
              <div className="flex items-center gap-2"><Switch id="hp" checked={hidePrices} onCheckedChange={setHide} /><Label htmlFor="hp" className="font-normal">{hidePrices ? <EyeOff className="mr-1 inline size-4" /> : <Eye className="mr-1 inline size-4" />}{t("Hide prices on the delivery slip", "مخفی کردن قیمت‌ها")}</Label></div>
            </Card>
            <div className="rounded-2xl border border-saffron-500/40 bg-gradient-to-br from-saffron-50 to-white p-5">
              <div className="mb-2 text-xs uppercase tracking-wide text-ink-400">{t("Preview · printed card", "پیش‌نمایش کارت")}</div>
              <div className="rounded-xl bg-white p-5 shadow-sm" dir={msgLang[gr.id] === "fa" ? "rtl" : "ltr"}>
                <div className="text-3xl">🎁</div>
                <p className="my-3 min-h-10 text-lg italic text-ink-900">{msgs[gr.id] || <span className="text-ink-400">{t("Your message appears here", "پیام شما اینجا نمایش داده می‌شود")}</span>}</p>
                <div className="text-sm text-ink-600">— {buyer.name.split(" ")[0]}</div>
                {!hidePrices && <div className="mt-3 border-t border-line-200 pt-2 text-xs text-ink-400">{groups[gi].lines.map((l) => productById(l.productId).name).slice(0, 3).join(", ")} · {fmtUsd(groups[gi].subtotal)}</div>}
              </div>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="grid grid-cols-3 gap-2">
              {([["card", "Card", "کارت", CreditCard], ["crypto", "Crypto", "رمزارز", Bitcoin], ["wallet", "Wallet", "کیف پول", Wallet]] as const).map(([v, en, fa, I]) => (
                <button key={v} onClick={() => { setRail(v); if (v === "wallet") setUseWallet(true) }} className={cn("flex flex-col items-center gap-1 rounded-xl border p-3 text-sm", rail === v ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line-200 bg-white")}><I className="size-5" />{t(en, fa)}{v === "card" && <span className="text-[10px] text-ink-400">{t("Recommended", "پیشنهادی")}</span>}</button>
              ))}
            </div>
            {rail === "card" && <CardPanel />}
            {rail === "crypto" && <CryptoPanel total={due} onPaid={() => { setCryptoPaid(true); toast.success("Payment detected") }} />}
            {rail === "wallet" && <WalletPanel apply={useWallet} setApply={setUseWallet} credit={buyer.wallet} total={sub} />}
            {rail !== "wallet" && buyer.wallet > 0 && <WalletPanel apply={useWallet} setApply={setUseWallet} credit={buyer.wallet} total={sub} />}
            {cryptoPaid && rail === "crypto" && <div className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Payment received on-chain.</div>}
          </>
        )}

        {step === 3 && (
          <>
            {groups.map((g) => (
              <Card key={g.recipient.id} className="gap-1 p-4 text-sm">
                <div className="flex items-center justify-between"><b>{g.recipient.avatar} {g.recipient.name}</b><span className="tabular">{fmtUsd(g.subtotal + g.fee)}</span></div>
                <div className="text-ink-600">{daysFor(g.recipient.city).find((d) => d.id === dayOf(g.recipient.id, g.recipient.city))?.label} · {winOf(g.recipient.id, g.recipient.city)}</div>
                <div className="flex items-center gap-2 text-ink-400">{g.lines.length} items <GiftChip on={!!msgs[g.recipient.id]} /></div>
              </Card>
            ))}
            <Card className="gap-1 p-4 text-sm"><div className="flex justify-between"><span>Pay with</span><b>{rail === "card" ? "Visa •••• 4242" : rail === "crypto" ? "USDC invoice" : "Wallet credit"}</b></div>{credit > 0 && <div className="flex justify-between text-brand-700"><span>Wallet credit</span><span className="tabular">−{fmtUsd(credit)}</span></div>}</Card>
            <p className="text-xs text-ink-600">Weighed items are estimates. Any small difference is refunded to your wallet or charged after delivery (max 10%).</p>
          </>
        )}

        <div className="flex gap-2 md:hidden"><NavBtns step={step} setStep={setStep} next={next} pay={pay} due={due} /></div>
      </div>

      <Card className="hidden h-fit gap-3 p-4 md:sticky md:top-20 md:flex">
        <h2 className="font-semibold">{t("Summary", "خلاصه")}</h2>
        {groups.map((g) => <div key={g.recipient.id} className="flex justify-between text-sm"><span className="text-ink-600">{g.recipient.name.split(" (")[0]}</span><span className="tabular">{fmtUsd(g.subtotal + g.fee)}</span></div>)}
        {credit > 0 && <div className="flex justify-between text-sm text-brand-700"><span>Wallet</span><span className="tabular">−{fmtUsd(credit)}</span></div>}
        <Separator /><div className="flex justify-between font-semibold"><span>{t("Due today", "پرداخت امروز")}</span><span className="tabular">{fmtUsd(due)}</span></div>
        <div className="flex flex-col gap-2"><NavBtns step={step} setStep={setStep} next={next} pay={pay} due={due} /></div>
      </Card>

      <Dialog open={tds} onOpenChange={setTds}>
        <DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{lang === "fa" ? "تأیید ۳D Secure" : "3D Secure verification"}</DialogTitle></DialogHeader><ThreeDSDialogBody onDone={finish} onCancel={() => { setTds(false); toast.error("Authentication cancelled") }} /></DialogContent>
      </Dialog>
    </div>
  )
}

function NavBtns({ step, setStep, next, pay, due }: { step: number; setStep: (n: number) => void; next: () => void; pay: () => void; due: number }) {
  const { t } = useApp()
  return (
    <>
      {step === 3 ? <Button className="h-12 flex-1 text-base" onClick={pay}>{t("Pay", "پرداخت")} {fmtUsd(due)}</Button> : <Button className="h-12 flex-1 text-base" onClick={next}>{t("Continue", "ادامه")}</Button>}
      {step > 0 ? <Button variant="outline" className="h-12" onClick={() => setStep(step - 1)}>{t("Back", "بازگشت")}</Button> : <Button asChild variant="outline" className="h-12"><Link to="/shop/cart">{t("Cart", "سبد")}</Link></Button>}
    </>
  )
}
