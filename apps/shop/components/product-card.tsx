import Link from "next/link"
import type { Locale } from "@snapremote/i18n"
import { formatMoney, mediaSrc, type CatalogProduct } from "../lib/catalog"

export function ProductCard({ p, locale, noPhoto }: { p: CatalogProduct; locale: Locale; noPhoto: string }) {
  const src = mediaSrc(p.images[0], "320")
  return (
    <Link href={`/p/${p.slug}`} className="group block overflow-hidden rounded-2xl border border-line-200 bg-white transition hover:shadow-md">
      <div className="flex aspect-square items-center justify-center bg-gradient-to-br from-saffron-50 to-surface-100 text-xs text-ink-400">
        {src ? (
          <img src={src} alt={p.images[0]?.alt[locale] ?? p.name} loading="lazy" className="size-full object-cover" />
        ) : (
          noPhoto
        )}
      </div>
      <div className="space-y-0.5 p-3">
        <div data-testid="product-name" className="line-clamp-2 text-sm font-medium">{p.name}</div>
        <div className="text-sm font-semibold text-brand-700">{formatMoney(p.priceFrom, locale)}</div>
      </div>
    </Link>
  )
}
