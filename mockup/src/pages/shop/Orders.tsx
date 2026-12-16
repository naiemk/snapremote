import { Link, useNavigate } from "react-router-dom"
import { RotateCw, ChevronRight } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EmptyState, StatusBadge } from "@/components/commerce"
import { fmtUsd, productById, type Order } from "@/data/mock"
import { useApp } from "@/lib/store"
import { Page, H1 } from "./_b/parts"
import { isActive, linesFor, myOrders } from "./_b/data"

function OrderCard({ o }: { o: Order }) {
  const { t, add } = useApp()
  const nav = useNavigate()
  const lines = linesFor(o)
  return (
    <Card className="gap-3 p-4">
      <Link to={`/shop/orders/${o.id}`} className="block space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-semibold text-ink-900">{o.recipient}</div>
            <div className="text-xs text-ink-600">{o.city}</div>
          </div>
          <StatusBadge status={o.status} />
        </div>
        <div className="flex items-center gap-1.5 text-xl">
          {lines.map((l) => <span key={l.pid}>{productById(l.pid).emoji}</span>)}
          <span className="ms-1 text-xs text-ink-400">{o.items} {t("items", "قلم")}</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-ink-600">{t("Delivery", "تحویل")}: {o.deliveryDay} · {o.window}</span>
          <span className="flex items-center font-semibold tabular">{fmtUsd(o.total)}<ChevronRight className="size-4 text-ink-400 rtl:rotate-180" /></span>
        </div>
      </Link>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => nav(`/shop/orders/${o.id}`)}>{o.status === "out_for_delivery" ? t("Track", "پیگیری") : t("Details", "جزئیات")}</Button>
        <Button size="sm" variant="secondary" onClick={() => { lines.forEach((l) => add(l.pid, l.qty)); toast.success(t("Items added to cart", "به سبد اضافه شد"), { description: o.id }); nav("/shop/cart") }}>
          <RotateCw /> {t("Reorder", "سفارش مجدد")}
        </Button>
      </div>
    </Card>
  )
}

export default function Orders() {
  const { t } = useApp()
  const active = myOrders.filter((o) => isActive(o.status))
  const past = myOrders.filter((o) => !isActive(o.status))
  return (
    <Page>
      <H1>{t("My orders", "سفارش‌های من")}</H1>
      <Tabs defaultValue="active">
        <TabsList>
          <TabsTrigger value="active">{t("Active", "فعال")} ({active.length})</TabsTrigger>
          <TabsTrigger value="past">{t("Past", "گذشته")} ({past.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="active" className="mt-3 space-y-3">
          {active.length ? active.map((o) => <OrderCard key={o.id} o={o} />) : <EmptyState emoji="📦" title={t("No active orders", "سفارش فعالی ندارید")} />}
        </TabsContent>
        <TabsContent value="past" className="mt-3 space-y-3">
          {past.map((o) => <OrderCard key={o.id} o={o} />)}
        </TabsContent>
      </Tabs>
    </Page>
  )
}
