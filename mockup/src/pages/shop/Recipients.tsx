import { Link, useNavigate } from "react-router-dom"
import { MapPin, Pencil, Plus } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { Page, H1 } from "./_b/parts"

export default function Recipients() {
  const { t, lang } = useApp()
  const nav = useNavigate()
  return (
    <Page>
      <H1 sub={t("Who you send to in Iran", "برای چه کسانی در ایران می‌فرستید")} action={<Button asChild><Link to="/shop/recipients/new"><Plus />{t("Add", "افزودن")}</Link></Button>}>{t("Recipients", "گیرندگان")}</H1>
      <div className="grid gap-3 sm:grid-cols-2">
        {recipients.map((r) => (
          <Card key={r.id} className="gap-3 p-4">
            <div className="flex items-start gap-3">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-2xl">{r.avatar}</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{lang === "fa" ? r.fa : r.name}</div>
                <div className="text-xs text-ink-600">{r.relation} · {r.phone}</div>
                <div className="mt-1 flex items-center gap-1 text-sm text-ink-600"><MapPin className="size-3.5" />{r.city} · {r.district}</div>
              </div>
              <Button variant="ghost" size="icon" aria-label="Edit" onClick={() => nav(`/shop/recipients/${r.id}`)}><Pencil /></Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {r.prefs.length ? r.prefs.map((p) => <Badge key={p} variant="secondary">{p}</Badge>) : <span className="text-xs text-ink-400">{t("No preferences set", "ترجیحی ثبت نشده")}</span>}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" asChild><Link to="/shop"  onClick={() => {}}>{t("Shop for", "خرید برای")} {r.name.split(" ")[0]}</Link></Button>
              <Button size="sm" variant="outline" onClick={() => nav(`/shop/recipients/${r.id}`)}>{t("Edit", "ویرایش")}</Button>
            </div>
          </Card>
        ))}
      </div>
    </Page>
  )
}
