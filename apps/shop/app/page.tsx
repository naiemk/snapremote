import Link from "next/link"
import { cn } from "@snapremote/ui"
import { BannerCarousel, type Banner } from "../components/hm/banner-carousel"
import { Rail } from "../components/hm/rail"
import { ProductCard } from "../components/product-card"
import { TrustStrip } from "../components/trust-strip"
import { getCountry, listCategories, listPackages, listProducts, type CatalogProduct } from "../lib/catalog"
import { listContent } from "../lib/content"
import { getT } from "../lib/locale"

const CAT_ICON: Record<string, string> = { pantry: "🫙", snacks: "🍪", drinks: "🥤" }
const CAT_ART = new Set<string>(["bread","staples","legumes","meat","dairy","fruit","vegetables","canned","beverages","nuts","spices","household","personal-care","senior-care"])
const TONES = ["bg-gradient-to-br from-brand-600 to-brand-700", "bg-gradient-to-br from-saffron-500 to-pomegranate-600", "bg-gradient-to-br from-ink-900 to-brand-700"]
const TILE_TONES = ["bg-brand-50", "bg-saffron-50", "bg-surface-100", "bg-brand-50"]

export default async function Home() {
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  const empty = { products: [] as CatalogProduct[], total: 0 }
  const [categories, deals, biggest, popular, packages, occasions] = await Promise.all([
    listCategories(country, locale).catch(() => []),
    listProducts(country, locale, { limit: 12, onSale: "true" }).catch(() => empty),
    listProducts(country, locale, { limit: 12, onSale: "true", sort: "discount" }).catch(() => empty),
    listProducts(country, locale, { limit: 12 }).catch(() => empty),
    listPackages(country, locale).catch(() => []),
    listContent(country, locale, "occasion").catch(() => []),
  ])
  const occasionHref = occasions[0] ? `/o/${occasions[0].slug}` : null
  const hasPackages = packages.length > 0
  const weeklyTitle = t("shop.hm.banner2.title")
  // Only advertise 10% while every visible package actually offers that weekly discount.
  const hasWeeklyDiscount = hasPackages && packages.every((p) =>
    p.cadence === "weekly" && p.contents && p.contents.retailMinor > 0 && p.contents.savingMinor * 10 === p.contents.retailMinor)
  const weeklyDiscount = hasWeeklyDiscount ? t("shop.hm.banner2.discount", { n: 10 }) : null
  const services = [
    { href: "#categories", icon: "🛒", label: t("shop.hm.svc.groceries") },
    hasPackages && { href: "/packages", icon: "🧺", label: t("shop.hm.svc.baskets") },
    occasionHref && { href: occasionHref, icon: "🎁", label: t("shop.hm.svc.occasions") },
    { href: "/account/wallet", icon: "💳", label: t("shop.hm.svc.credit") },
  ].filter(Boolean) as { href: string; icon: string; label: string }[]
  const serviceClass = "flex min-w-0 flex-col items-center gap-1.5 text-center text-xs font-medium text-ink-900"
  const serviceIconClass = "flex size-12 items-center justify-center rounded-full bg-brand-50 text-2xl ring-1 ring-line-200 sm:size-16 sm:text-3xl"
  const banners: Banner[] = [
    { href: "#categories", emoji: "🧺", tone: TONES[0]!, title: t("shop.hm.banner1.title"), sub: t("shop.hm.banner1.sub") },
    ...(hasPackages ? [{ href: "/packages", emoji: "🧺", tone: TONES[1]!, title: weeklyDiscount ? `${weeklyTitle} ${weeklyDiscount}` : weeklyTitle, sub: t("shop.hm.banner2.sub") }] : []),
    { href: occasionHref ?? "/account/wallet", emoji: "🎁", tone: TONES[2]!, title: t("shop.hm.banner3.title"), sub: t("shop.hm.banner3.sub") },
  ]
  const tiles = [
    { href: categories[0] ? `/c/${categories[0].slug}` : "#categories", emoji: "🥫", title: t("shop.hm.tile1.title"), sub: t("shop.hm.tile1.sub") },
    hasPackages
      ? { href: "/packages", emoji: "🧺", title: weeklyTitle, sub: weeklyDiscount ?? t("shop.hm.banner2.sub") }
      : { href: "#categories", emoji: "🧺", title: t("shop.hm.tile2.title"), sub: t("shop.hm.tile2.sub") },
    { href: occasionHref ?? "#categories", emoji: "🎂", title: t("shop.hm.tile3.title"), sub: t("shop.hm.tile3.sub") },
    { href: "/account/wallet", emoji: "💳", title: t("shop.hm.tile4.title"), sub: t("shop.hm.tile4.sub") },
  ]
  const rails = [
    { id: "deals", products: deals.products, tone: "bg-gradient-to-b from-pomegranate-600 to-pomegranate-600/85" },
    { id: "biggest", products: biggest.products, tone: "bg-gradient-to-b from-saffron-500 to-saffron-500/80" },
    { id: "popular", products: popular.products, tone: "bg-gradient-to-b from-brand-600 to-brand-700" },
  ] as const
  return (
    <div className="space-y-6">
      <h1 className="sr-only">{t("shop.home.title")}</h1>
      <nav className="grid gap-1 sm:gap-2" style={{ gridTemplateColumns: `repeat(${services.length + 1}, minmax(0, 1fr))` }} data-testid="home-services">
        {services.map((s) => (
          <Link key={s.label} href={s.href} className={serviceClass}>
            <span className={serviceIconClass} aria-hidden>{s.icon}</span>
            <span className="max-w-full break-words leading-tight">{s.label}</span>
          </Link>
        ))}
        <a href={`/welcome/request?source=app&lang=${locale}`} className={serviceClass} data-track="home-request-link" data-testid="home-request-link">
          <span className={serviceIconClass} aria-hidden>📝</span>
          <span className="max-w-full break-words leading-tight">{t("landing.hero.request")}</span>
        </a>
      </nav>
      <BannerCarousel banners={banners} />
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((x, i) => (
          <Link key={x.title} href={x.href} className={cn("relative flex h-24 flex-col justify-center overflow-hidden rounded-2xl p-3 ring-1 ring-line-200", TILE_TONES[i])}>
            <span className="text-sm font-bold">{x.title}</span>
            <span className="text-[11px] text-ink-600">{x.sub}</span>
            <span aria-hidden className="absolute -end-1 -bottom-2 text-5xl opacity-90">{x.emoji}</span>
          </Link>
        ))}
      </div>
      {rails.map((r) =>
        r.products.length > 0 ? (
          <Rail key={r.id} testId={`rail-${r.id}`} title={t(`shop.hm.rail.${r.id}`)} seeAll={t("shop.home.seeAll")} href={`/deals?view=${r.id}`} tone={r.tone}>
            {r.products.map((p) => <ProductCard key={p.id} p={p} locale={locale} className="w-[38%] min-w-[136px] max-w-[176px] shrink-0 snap-start" />)}
          </Rail>
        ) : null,
      )}
      {categories.length > 0 && (
        <section id="categories" className="scroll-mt-40 space-y-3">
          <h2 className="text-lg font-bold">{t("shop.home.categories")}</h2>
          <div className="grid grid-cols-4 gap-x-2 gap-y-4 md:grid-cols-8">
            {categories.map((c) => (
              <Link key={c.id} href={`/c/${c.slug}`} data-track="category-tile" className="flex flex-col items-center gap-1.5 text-center text-xs font-medium">
                {CAT_ART.has(c.slug) ? (
                  <img src={`/cat/${c.slug}.svg`} alt="" width={64} height={64} loading="lazy" className="size-16 rounded-full object-cover ring-1 ring-line-200" />
                ) : (
                  <span className="flex size-16 items-center justify-center rounded-full bg-saffron-50 text-3xl ring-1 ring-line-200" aria-hidden>{CAT_ICON[c.slug] ?? "🛒"}</span>
                )}
                <span className="line-clamp-2 leading-tight">{c.name}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
      <TrustStrip t={t} />
    </div>
  )
}
