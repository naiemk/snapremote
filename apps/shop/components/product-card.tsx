import Link from "next/link"
import { createT, type Locale } from "@snapremote/i18n"
import { formatMoney, mediaSrc, type CatalogProduct } from "../lib/catalog"
import { QtyControl } from "./hm/qty-control"

const unitLabel = (p: CatalogProduct) => {
  const v = p.variants.length === 1 ? p.variants[0] : undefined
  if (v?.name) return v.name
  if (v?.weightG) return v.weightG >= 1000 ? `${v.weightG / 1000} kg` : `${v.weightG} g`
  return ""
}

/** Storefront product card: square photo with the quick-add corner button, % pill, price and was-price. */
export function ProductCard({ p, locale, noPhoto, className = "" }: { p: CatalogProduct; locale: Locale; noPhoto?: string; className?: string }) {
  const t = createT(locale)
  const src = mediaSrc(p.images[0], "320")
  const single = p.variants.length === 1 ? p.variants[0]! : null
  const label = unitLabel(p)
  const shown = single?.price ?? p.priceFrom
  const was = single ? single.compareAt : p.compareAtFrom
  const pct = p.discountPct
  const name = label && !p.name.includes(label) ? `${p.name} ${label}` : p.name
  return (
    <div className={`group relative overflow-hidden rounded-2xl border border-line-200 bg-white ${className}`}>
      <div className="relative aspect-square bg-gradient-to-br from-saffron-50 to-surface-100">
        <Link href={`/p/${p.slug}`} tabIndex={-1} aria-hidden className="flex size-full items-center justify-center text-xs text-ink-400">
          {src ? <img src={src} alt={p.images[0]?.alt[locale] ?? p.name} loading="lazy" className="size-full object-cover" /> : (noPhoto ?? t("shop.catalog.noPhoto"))}
        </Link>
        {pct ? <span className="pointer-events-none absolute start-2 top-2 rounded-full bg-pomegranate-600 px-2 py-0.5 text-[11px] font-bold text-white">{t("shop.hm.pill", { n: String(pct) })}</span> : null}
        <QtyControl variantId={single?.id ?? null} slug={p.slug} name={p.name} labels={{ add: t("shop.hm.add"), inc: t("shop.hm.inc"), dec: t("shop.hm.dec"), options: t("shop.hm.chooseOptions") }} />
      </div>
      <Link href={`/p/${p.slug}`} className="block space-y-1 p-2.5 pb-3">
        <div data-testid="product-name" className="line-clamp-2 min-h-[2.5rem] text-[13px] leading-5 font-medium text-ink-900">{name}</div>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-base font-extrabold text-ink-900">{formatMoney(shown, locale)}</span>
          {was && pct ? <span className="text-xs text-ink-400 line-through">{formatMoney(was, locale)}</span> : null}
        </div>
      </Link>
    </div>
  )
}
