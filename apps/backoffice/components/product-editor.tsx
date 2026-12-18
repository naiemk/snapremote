import Link from "next/link"
import { Badge, Card, CardContent, Input } from "@snapremote/ui"
import { createT, type Locale } from "@snapremote/i18n"
import type { EditorData } from "../lib/editor-data"
import { ActionForm } from "./action-form"
import { ProductForm } from "./product-form"
import { UploadForm } from "./upload-form"
import { addVariant, setPrice, setRestricted, setStatus, updateProduct } from "../app/admin/catalog/actions"

/** Product editor. `write` hides every control for staff without catalog:write (the API enforces it anyway). */
export function ProductEditor({ product, priceLists, apiBase, fatal, lang = "en", write = false, compliance = false }: EditorData & { lang?: Locale; write?: boolean; compliance?: boolean }) {
  const t = createT(lang)
  if (!product) return <p className="rounded-lg bg-pomegranate-50 p-3 text-sm text-pomegranate-600">{fatal}</p>
  const name = product.translations.find((x) => x.locale === "en")?.name ?? product.slug
  const id = <input type="hidden" name="id" value={product.id} />
  return (
    <div className="space-y-4">
      <Link href="/admin/catalog" className="text-xs text-ink-600">
        {t("bo.catalog.back")}
      </Link>
      <h1 className="text-xl font-semibold">
        {name} <Badge variant={product.status === "published" ? "default" : "secondary"}>{t(`bo.catalog.status.${product.status}`)}</Badge>
        {product.restricted && <> <Badge variant="destructive">{t("bo.catalog.restricted")}</Badge></>}
      </h1>
      {compliance && (
        <Card>
          <CardContent className="space-y-2 py-4 text-sm">
            <p className="text-xs text-ink-600">{t("bo.catalog.restrictedHint")}</p>
            <ActionForm action={setRestricted} submit={t(product.restricted ? "bo.catalog.restrictOff" : "bo.catalog.restrictOn")} variant={product.restricted ? "outline" : "destructive"}>
              {id}
              <input type="hidden" name="restricted" value={product.restricted ? "0" : "1"} />
              <Input name="reason" required minLength={3} maxLength={500} placeholder={t("bo.catalog.restrictReason")} aria-label={t("bo.catalog.restrictReason")} className="h-8 w-64" />
            </ActionForm>
          </CardContent>
        </Card>
      )}
      {write && (
        <div className="flex flex-wrap gap-2">
          {product.status !== "published" && product.status !== "archived" && (
            <ActionForm action={setStatus} submit={t("bo.catalog.publish")}>{id}<input type="hidden" name="to" value="publish" /></ActionForm>
          )}
          {product.status === "published" && (
            <ActionForm action={setStatus} submit={t("bo.catalog.unpublish")} variant="outline">{id}<input type="hidden" name="to" value="unpublish" /></ActionForm>
          )}
          {product.status !== "archived" && (
            <ActionForm action={setStatus} submit={t("bo.catalog.archive")} variant="destructive" confirm={t("bo.catalog.archiveConfirm")}>{id}<input type="hidden" name="to" value="archive" /></ActionForm>
          )}
        </div>
      )}
      <Card>
        <CardContent className="py-4">
          {write ? (
            <ProductForm product={product} action={updateProduct} lang={lang} submit={t("bo.settings.save")} />
          ) : (
            <div className="space-y-1 text-sm">
              <div>{t("bo.catalog.slug")}: {product.slug}</div>
              <div>{t("bo.catalog.unit")}: {product.unit}</div>
              <div>{t("bo.catalog.countries")}: {product.countries.join(", ") || "-"}</div>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 py-4 text-sm">
          {product.variants.map((v) => (
            <div key={v.id} className="space-y-1">
              <div className="font-medium">{v.sku}</div>
              {write ? (
                priceLists.map((pl) => (
                  <ActionForm key={pl.id} action={setPrice} submit={t("bo.settings.save")} variant="outline">
                    {id}
                    <input type="hidden" name="variantId" value={v.id} />
                    <input type="hidden" name="priceListId" value={pl.id} />
                    <label className="flex items-center gap-2 text-xs">
                      {pl.name} ({pl.currency}, {pl.status})
                      <Input name="amount" inputMode="decimal" required defaultValue={((v.prices.find((p) => p.priceListId === pl.id)?.amountMinor ?? 0) / 100).toFixed(2)} className="h-8 w-24" />
                    </label>
                  </ActionForm>
                ))
              ) : (
                <div className="text-ink-600">{v.prices.map((p) => `${priceLists.find((pl) => pl.id === p.priceListId)?.name ?? ""} ${(p.amountMinor / 100).toFixed(2)}`).join(", ") || "-"}</div>
              )}
            </div>
          ))}
          {write && (
            <ActionForm action={addVariant} submit={t("bo.catalog.addVariant")} variant="outline">
              {id}
              <Input name="sku" placeholder="SKU" required className="h-8 w-40" />
              <Input name="weightG" inputMode="numeric" placeholder="g" className="h-8 w-20" />
            </ActionForm>
          )}
        </CardContent>
      </Card>
      {write && (
        <Card>
          <CardContent className="py-4">
            <UploadForm submit={t("bo.catalog.upload")}>
              {id}
              <input type="file" name="photo" accept="image/*" required className="max-w-full text-sm" />
              <Input name="alt" placeholder={t("bo.catalog.alt")} className="h-8 w-48" />
            </UploadForm>
          </CardContent>
        </Card>
      )}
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
