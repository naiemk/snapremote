import { useState } from "react"
import { ArrowDownLeft, ArrowUpRight, Gift, Plus, RotateCcw, Wallet as WalletIcon } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { buyer, fmtUsd } from "@/data/mock"
import { useApp } from "@/lib/store"
import { cn } from "@/lib/utils"
import { Field, H1, Page } from "./_b/parts"
import { walletHistory } from "./_b/data"

const icons = { credit: ArrowDownLeft, refund: RotateCcw, debit: ArrowUpRight, topup: Plus, gift: Gift } as const

export default function Wallet() {
  const { t } = useApp()
  const [bal, setBal] = useState(buyer.wallet)
  const [hist, setHist] = useState(walletHistory)
  const [mode, setMode] = useState<null | "topup" | "gift">(null)
  const [amt, setAmt] = useState(25)
  const submit = () => {
    if (mode === "topup") {
      setBal(bal + amt)
      setHist([{ id: "n" + hist.length, kind: "topup", title: t("Top-up", "شارژ"), note: "Visa •••• 4242", amt, date: "Today" }, ...hist])
      toast.success(t(`Added ${fmtUsd(amt)} to wallet`, `${fmtUsd(amt)} به کیف پول اضافه شد`))
    } else {
      setBal(bal - amt)
      setHist([{ id: "n" + hist.length, kind: "debit", title: t("Gift credit sent", "هدیه ارسال شد"), note: "To a friend", amt: -amt, date: "Today" }, ...hist])
      toast.success(t(`Sent ${fmtUsd(amt)} gift credit`, `${fmtUsd(amt)} هدیه ارسال شد`))
    }
    setMode(null)
  }
  return (
    <Page>
      <H1>{t("Wallet", "کیف پول")}</H1>
      <Card className="gap-3 bg-brand-700 p-5 text-white">
        <div className="flex items-center gap-2 text-sm text-brand-50"><WalletIcon className="size-4" />{t("Wallet balance", "موجودی کیف پول")}</div>
        <div className="text-4xl font-semibold tabular">{fmtUsd(bal)}</div>
        <p className="text-xs text-brand-50">{t("Used automatically at checkout. Settle-ups and refunds land here.", "هنگام پرداخت خودکار استفاده می‌شود. اختلاف‌ها و بازپرداخت‌ها اینجا می‌آیند.")}</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setMode("topup")}><Plus />{t("Top up", "شارژ")}</Button>
          <Button variant="secondary" onClick={() => setMode("gift")}><Gift />{t("Gift credit", "هدیه اعتبار")}</Button>
        </div>
      </Card>
      <div className="font-semibold">{t("History", "تاریخچه")}</div>
      <Card className="gap-0 divide-y divide-line-200 p-0">
        {hist.map((h) => {
          const I = icons[h.kind as keyof typeof icons]
          return (
            <div key={h.id} className="flex items-center gap-3 p-3">
              <span className={cn("flex size-9 items-center justify-center rounded-full", h.amt > 0 ? "bg-brand-50 text-brand-700" : "bg-surface-100 text-ink-600")}><I className="size-4" /></span>
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{h.title}</div><div className="truncate text-xs text-ink-400">{h.note} · {h.date}</div></div>
              <div className={cn("text-sm font-semibold tabular", h.amt > 0 ? "text-brand-600" : "text-ink-900")}>{h.amt > 0 ? "+" : "−"}{fmtUsd(Math.abs(h.amt))}</div>
            </div>
          )
        })}
      </Card>
      <Dialog open={!!mode} onOpenChange={(o) => !o && setMode(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{mode === "gift" ? t("Gift credit to a friend", "هدیه اعتبار به دوست") : t("Top up wallet", "شارژ کیف پول")}</DialogTitle><DialogDescription>{mode === "gift" ? t("They can spend it on any delivery.", "می‌توانند برای هر تحویلی استفاده کنند.") : t("Charged to Visa •••• 4242", "از کارت ویزا •••• ۴۲۴۲")}</DialogDescription></DialogHeader>
          <div className="flex gap-2">{[10, 25, 50, 100].map((v) => <Button key={v} variant={amt === v ? "default" : "outline"} className="flex-1" onClick={() => setAmt(v)}>${v}</Button>)}</div>
          {mode === "gift" && <><Field label={t("Friend's email", "ایمیل دوست")}><Input type="email" placeholder="friend@example.com" /></Field><Field label={t("Message", "پیام")}><Textarea rows={2} placeholder={t("Happy Birthday!", "یلدا مبارک!")} /></Field></>}
          <DialogFooter><Button onClick={submit} disabled={mode === "gift" && amt > bal}>{mode === "gift" ? t("Send gift", "ارسال هدیه") : t("Add funds", "افزودن")} {fmtUsd(amt)}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
