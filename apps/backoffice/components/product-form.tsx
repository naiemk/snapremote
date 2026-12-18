import { LOCALES, createT, type Locale } from "@snapremote/i18n"
import { Input } from "@snapremote/ui"
import type { Product } from "../lib/catalog-api"
import { ActionForm, type ActionResult } from "./action-form"

const COUNTRIES = ["US", "CA", "SE", "AE", "TR", "IR"] as const

/** Create/edit form for a product: flags, countries and one name+description per language. */
export function ProductForm({ product, action, lang, submit, withSlug }: { product?: Product | null; action: (p: ActionResult, fd: FormData) => Promise<ActionResult>; lang: Locale; submit: string; withSlug?: boolean }) {
  const t = createT(lang)
  const tr = (l: Locale) => product?.translations.find((x) => x.locale === l)
  return (
    <ActionForm action={action} submit={submit} className="space-y-3">
      {product && <input type="hidden" name="id" value={product.id} />}
      <div className="flex flex-wrap gap-3 text-sm">
        {withSlug && <label className="grid gap-1 text-xs">{t("bo.catalog.slug")}<Input name="slug" required pattern="[a-z0-9-]+" className="h-8 w-48" /></label>}
        <label className="grid gap-1 text-xs">{t("bo.catalog.unit")}<Input name="unit" defaultValue={product?.unit ?? "pcs"} className="h-8 w-24" /></label>
        {withSlug && <label className="grid gap-1 text-xs">SKU<Input name="sku" className="h-8 w-40" /></label>}
        <label className="flex items-end gap-1 pb-1"><input type="checkbox" name="perishable" defaultChecked={product?.perishable} />{t("bo.catalog.perishable")}</label>
        <label className="flex items-end gap-1 pb-1"><input type="checkbox" name="essential" defaultChecked={product?.essential} />{t("bo.catalog.essential")}</label>
      </div>
      <div className="flex flex-wrap gap-3 text-sm">
        <span className="text-xs">{t("bo.catalog.countries")}</span>
        {COUNTRIES.map((c) => (
          <label key={c} className="flex items-center gap-1"><input type="checkbox" name="countries" value={c} defaultChecked={product?.countries.includes(c)} />{c}</label>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {LOCALES.map((l) => (
          <div key={l} dir={l === "fa" ? "rtl" : "ltr"} className="space-y-1">
            <div className="text-xs uppercase text-ink-400">{l}</div>
            <Input name={`name_${l}`} defaultValue={tr(l)?.name ?? ""} placeholder={t("bo.catalog.name")} className="h-8" />
            <textarea name={`desc_${l}`} defaultValue={tr(l)?.description ?? ""} rows={2} placeholder={t("bo.catalog.description")} className="w-full rounded-lg border border-line-200 px-2 py-1 text-sm" />
          </div>
        ))}
      </div>
    </ActionForm>
  )
}
