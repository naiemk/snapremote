import Link from "next/link"
import { notFound } from "next/navigation"
import { Card, CardContent } from "@snapremote/ui"
import { AddToCart } from "../../../components/buy/add-to-cart"
import { formatMoney, getCountry, getProduct, mediaSrc } from "../../../lib/catalog"
import { getT } from "../../../lib/locale"

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  const p = await getProduct(country, locale, slug).catch(() => null)
  if (!p) notFound()
  const hero = mediaSrc(p.images[0], "1280")
  return (
    <div className="space-y-6">
      <nav className="text-xs text-ink-600">
        <Link href="/">{t("nav.home")}</Link>
        {p.category && (
          <>
            {" / "}
            <Link href={`/c/${p.category.slug}`}>{p.category.name}</Link>
          </>
        )}
      </nav>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-2">
          <div className="flex aspect-square items-center justify-center overflow-hidden rounded-2xl bg-surface-100 text-sm text-ink-400">
            {hero ? (
              <img src={hero} alt={p.images[0]?.alt[locale] ?? p.name} className="size-full object-cover" />
            ) : (
              t("shop.catalog.noPhoto")
            )}
          </div>
          {p.images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto">
              {p.images.slice(1).map((im) => (
                <img key={im.id} src={mediaSrc(im, "320") ?? ""} alt={im.alt[locale] ?? p.name} loading="lazy" className="size-20 shrink-0 rounded-xl object-cover" />
              ))}
            </div>
          )}
        </div>
        <div className="space-y-4">
          <h1 className="text-2xl font-semibold">{p.name}</h1>
          <div className="text-2xl font-bold text-brand-700">{t("shop.catalog.from", { price: formatMoney(p.priceFrom, locale) })}</div>
          {p.perishable && <div className="text-sm text-pomegranate-600">{t("shop.catalog.perishable")}</div>}
          <AddToCart locale={locale} variants={p.variants.map((v) => ({ id: v.id, label: v.name ?? v.sku, price: formatMoney(v.price, locale) }))} />
          <Card>
            <CardContent className="space-y-2 py-4">
              <h2 className="text-sm font-semibold">{t("shop.catalog.options")}</h2>
              <ul className="divide-y divide-line-200 text-sm">
                {p.variants.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-2 py-2">
                    <span>{v.name ?? v.sku}</span>
                    <span className="font-medium">{formatMoney(v.price, locale)}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
      {p.description && (
        <section className="space-y-2">
          <h2 className="font-semibold">{t("shop.catalog.about")}</h2>
          <p className="text-sm text-ink-600">{p.description}</p>
        </section>
      )}
    </div>
  )
}
