import { Link } from "react-router-dom"
import { CalendarDays, ChevronRight, Plus } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Pill } from "@/components/commerce"
import { fmtUsd, plans, recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { Page, H1 } from "./_b/parts"
import { subs } from "./_b/data"

export default function Subscriptions() {
  const { t } = useApp()
  return (
    <Page>
      <H1 sub={t("Weekly and monthly boxes", "بسته‌های هفتگی و ماهانه")} action={<Button asChild><Link to="/shop/packages"><Plus />{t("New", "جدید")}</Link></Button>}>{t("Subscriptions", "اشتراک‌ها")}</H1>
      {subs.map((s) => {
        const r = recipients.find((x) => x.id === s.recipientId)!
        const plan = plans.find((p) => p.id === s.planId)!
        return (
          <Link key={s.id} to={`/shop/subscriptions/${s.id}`}>
            <Card className="mb-3 gap-3 p-4">
              <div className="flex items-start gap-3">
                <span className="flex size-12 items-center justify-center rounded-xl bg-brand-50 text-2xl">{plan.emoji}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{s.plan}</div>
                  <div className="text-sm text-ink-600">{t("For", "برای")} {r.name} · {r.city}</div>
                </div>
                <Pill tone={s.status === "active" ? "good" : "warn"}>{s.status === "active" ? t("Active", "فعال") : t("Paused", "متوقف")}</Pill>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-ink-600"><CalendarDays className="size-4" />{s.status === "active" ? `${t("Next delivery", "تحویل بعدی")}: ${s.next}` : s.next}</span>
                <span className="flex items-center font-semibold tabular">{fmtUsd(s.price)}<span className="font-normal text-ink-400">/{s.freq === "weekly" ? t("wk", "هفته") : t("mo", "ماه")}</span><ChevronRight className="size-4 text-ink-400 rtl:rotate-180" /></span>
              </div>
            </Card>
          </Link>
        )
      })}
    </Page>
  )
}
