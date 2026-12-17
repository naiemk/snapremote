import { Link, useNavigate } from "react-router-dom"
import { ArrowRight, Camera, Handshake, CreditCard, RotateCcw, Truck } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Carousel, CarouselContent, CarouselItem } from "@/components/ui/carousel"
import { CategoryTile, ProductCard, RecipientPicker } from "@/components/commerce"
import { categories, plans, products, fmtUsd, productById } from "@/data/mock"
import { useApp } from "@/lib/store"
import { DayChip, rById, nextDay } from "./_a/shared"

export default function Home() {
  const { t, lang, activeRecipientId, setQty } = useApp()
  const nav = useNavigate()
  const r = rById(activeRecipientId)
  const best = products.filter((p) => (p.rating ?? 0) >= 4.6 && p.available !== "out").slice(0, 10)
  const last = ["p1", "p15", "p4", "p11"]
  const lastTotal = last.reduce((s, id) => s + productById(id).price * (id === "p4" ? 2 : 1), 0)
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4">
      <section className="rounded-2xl bg-brand-600 p-5 text-white">
        <div className="text-sm opacity-90">{t("Shopping for", "خرید برای")}</div>
        <h1 className="text-2xl font-bold">{r.avatar} {lang === "fa" ? r.fa : r.name}</h1>
        <p className="mt-1 text-sm opacity-90">{r.district}, {r.city}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <DayChip className="bg-white text-brand-700">{t("Next delivery", "تحویل بعدی")}: {nextDay(r.id)}</DayChip>
          <span className="text-xs opacity-80">{t("Order within 3h 20m", "تا ۳ ساعت و ۲۰ دقیقه دیگر سفارش دهید")}</span>
        </div>
        <Button className="mt-4 h-10 bg-white text-brand-700 hover:bg-white/90" onClick={() => nav("/shop/search")}>{t("Start shopping", "شروع خرید")} <ArrowRight className="rtl:rotate-180" /></Button>
      </section>
      <RecipientPicker />

      <section>
        <h2 className="mb-3 font-semibold">{t("Categories", "دسته‌بندی‌ها")}</h2>
        <div className="grid grid-cols-4 gap-3 sm:grid-cols-6 lg:grid-cols-12">{categories.map((c) => <CategoryTile key={c.id} c={c} />)}</div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">{t("Packages", "بسته‌ها")}</h2><Link to="/shop/packages" className="text-sm text-brand-700">{t("See all", "همه")}</Link></div>
        <div className="flex gap-3 overflow-x-auto pb-1">
          {plans.slice(0, 4).map((p) => (
            <Link key={p.id} to={`/shop/packages/${p.id}`} className="w-44 shrink-0">
              <Card className="gap-1 p-3">
                <div className="text-3xl">{p.emoji}</div>
                <div className="text-sm font-medium">{p.name}</div>
                <div className="text-xs text-ink-400">{p.items} {t("items", "قلم")} · {p.weekly ? t("weekly", "هفتگی") : t("monthly", "ماهانه")}</div>
                <div className="font-semibold tabular">{fmtUsd(p.price)}</div>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <Link to="/shop/occasions/holiday" className="flex items-center gap-4 rounded-2xl bg-gradient-to-br from-pomegranate-600 to-[#7a1230] p-5 text-white">
        <div className="text-5xl">🍉</div>
        <div className="flex-1">
          <div className="text-xs uppercase opacity-80">{t("Holiday · 21 Dec", "شب یلدا · ۳۰ آذر")}</div>
          <div className="text-lg font-bold">{t("Send a holiday feast to the family", "یک شب یلدا را برای خانواده بفرستید")}</div>
          <div className="text-sm opacity-90">{t("Pomegranate, watermelon, nuts & a card from you", "انار، هندوانه، آجیل و کارت شما")}</div>
        </div>
        <ArrowRight className="rtl:rotate-180" />
      </Link>

      <section>
        <h2 className="mb-3 font-semibold">{t("Best sellers", "پرفروش‌ها")}</h2>
        <Carousel opts={{ align: "start", dragFree: true }}>
          <CarouselContent>{best.map((p) => <CarouselItem key={p.id} className="basis-[46%] sm:basis-1/4 lg:basis-1/5"><ProductCard p={p} /></CarouselItem>)}</CarouselContent>
        </Carousel>
      </section>

      <Card className="flex-row items-center gap-3 p-4">
        <RotateCcw className="size-6 text-brand-600" />
        <div className="flex-1">
          <div className="font-medium">{t("Reorder your last basket", "تکرار آخرین سبد")}</div>
          <div className="text-xs text-ink-600">{r.name.split(" (")[0]} · 14 Dec · 4 {t("items", "قلم")} · {fmtUsd(lastTotal)}</div>
        </div>
        <Button className="h-10" onClick={() => { last.forEach((id) => setQty(id, r.id, id === "p4" ? 2 : 1)); toast.success(t("Last basket added", "سبد قبلی اضافه شد")); nav("/shop/cart") }}>{t("Reorder", "سفارش مجدد")}</Button>
      </Card>

      <section className="rounded-2xl border border-line-200 bg-white p-5">
        <h2 className="mb-4 font-semibold">{t("How it works", "چطور کار می‌کند")}</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { i: CreditCard, a: t("You pay in USD", "شما به دلار پرداخت می‌کنید"), b: t("Card, crypto or wallet credit.", "کارت، رمزارز یا اعتبار کیف پول.") },
            { i: Handshake, a: t("We arrange with local stores", "ما با فروشگاه‌های محلی هماهنگ می‌کنیم"), b: t("Our local team buys fresh from trusted vendors.", "تیم محلی ما از فروشندگان معتبر خرید می‌کند.") },
            { i: Camera, a: t("Photo proof of delivery", "عکس تحویل"), b: t("You get a photo when it reaches the door.", "هنگام تحویل عکس دریافت می‌کنید.") },
          ].map((s, i) => (
            <div key={i} className="flex gap-3"><div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600"><s.i className="size-5" /></div><div><div className="text-sm font-medium">{i + 1}. {s.a}</div><div className="text-xs text-ink-600">{s.b}</div></div></div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2 text-xs text-ink-600"><Truck className="size-4" /> {t("Delivered in 1–3 days in your area", "تحویل ۱ تا ۳ روزه در منطقه شما")}</div>
      </section>
    </div>
  )
}
