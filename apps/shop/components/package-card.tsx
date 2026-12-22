import Link from "next/link"
import type { Locale } from "@snapremote/i18n"
import { formatMoney, type CatalogPackage } from "../lib/catalog"

/** Basket card: name, real price and (when the detail is loaded) item count. */
export function PackageCard({ p, locale, itemsLabel, cadence, testId = "package-card" }: { p: CatalogPackage; locale: Locale; itemsLabel: string | null; cadence: string; testId?: string }) {
  return (
    <Link href={`/packages/${p.slug}`} data-testid={testId} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line-200 bg-white transition hover:shadow-md">
      <div className="flex h-20 items-center justify-center bg-gradient-to-br from-saffron-50 to-brand-50 text-4xl" aria-hidden>🧺</div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3 className="line-clamp-2 font-semibold">{p.name}</h3>
        {itemsLabel && <p className="text-xs text-ink-600">{itemsLabel}</p>}
        <p className="mt-auto pt-1 text-lg font-bold text-brand-700">
          {formatMoney(p.price, locale)} <span className="text-xs font-normal text-ink-600">{cadence}</span>
        </p>
      </div>
    </Link>
  )
}
