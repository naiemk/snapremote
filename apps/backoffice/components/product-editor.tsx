import Link from "next/link"
import { Badge, Card, CardContent } from "@snapremote/ui"
import { createT, type Locale } from "@snapremote/i18n"
import type { EditorData } from "../lib/editor-data"

const LOCALES: Locale[] = ["en", "sv", "fa", "tr"]

/**
 * Read-only product view. There is no staff sign-in yet, so mutations stay API/MCP-only
 * (no anonymous server actions). Add forms here once session auth exists.
 */
export function ProductEditor({ product, priceLists, apiBase, fatal, lang = "en" }: EditorData & { lang?: Locale }) {
  const t = createT(lang)
  if (!product) return <p className="rounded-lg bg-pomegranate-50 p-3 text-sm text-pomegranate-600">{fatal}</p>
  const tr = (l: Locale) => product.translations.find((x) => x.locale === l)
  return (
    <div className="space-y-4">
      <Link href="/admin/catalog" className="text-xs text-ink-600">
        {t("bo.catalog.back")}
      </Link>
      <h1 className="text-xl font-semibold">
        {tr("en")?.name ?? product.slug} <Badge variant={product.status === "published" ? "default" : "secondary"}>{t(`bo.catalog.status.${product.status}`)}</Badge>
      </h1>
      <Card>
        <CardContent className="space-y-1 py-4 text-sm">
          <div>{t("bo.catalog.slug")}: {product.slug}</div>
          <div>{t("bo.catalog.unit")}: {product.unit}</div>
          <div>{t("bo.catalog.countries")}: {product.countries.join(", ") || "-"}</div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 py-4">
          {LOCALES.map((l) => (
            <div key={l} dir={l === "fa" ? "rtl" : "ltr"} className="text-sm">
              <div className="text-xs uppercase text-ink-400">{l}</div>
              <div className="font-medium">{tr(l)?.name ?? "-"}</div>
              <div className="text-ink-600">{tr(l)?.description}</div>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-2 py-4 text-sm">
          {product.variants.map((v) => (
            <div key={v.id}>
              {v.sku}: {v.prices.map((p) => `${priceLists.find((pl) => pl.id === p.priceListId)?.name ?? ""} ${(p.amountMinor / 100).toFixed(2)}`).join(", ") || "-"}
            </div>
          ))}
        </CardContent>
      </Card>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {product.images.map((im) => (
          <li key={im.id}>
            <img src={`${apiBase}${im.urls["320"]}`} alt="" className="aspect-square w-full rounded-lg object-cover" />
          </li>
        ))}
      </ul>
    </div>
  )
}
