import Link from "next/link"
import { Badge, Button, Card, Input } from "@snapremote/ui"
import { CatalogApiError, api, hasToken, publicApiBase, type ProductSummary } from "../../../lib/catalog-api"
import { can, requireScope } from "../../../lib/auth"
import { getT } from "../../../lib/locale"

const money = (m: ProductSummary["priceFrom"]) => (m ? `${(m.amountMinor / 100).toFixed(2)} ${m.currency}` : "-")

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const staff = await requireScope("catalog:read")
  const sp = await searchParams
  const { locale, t } = await getT()
  let rows: ProductSummary[] = []
  let error: string | null = hasToken() ? null : t("bo.catalog.needToken")
  if (!error) {
    try {
      rows = (await api.listProducts(sp)).products
    } catch (e) {
      error = e instanceof CatalogApiError ? e.message : t("bo.catalog.error")
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t("bo.catalog.title")}</h1>
        {can(staff, "catalog:write") && <Link href="/admin/catalog/new" className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm text-white">{t("bo.catalog.new")}</Link>}
      </div>
      <form className="flex flex-wrap gap-2">
        <Input name="q" defaultValue={sp.q} placeholder={t("bo.catalog.search")} className="w-64" />
        <select name="status" defaultValue={sp.status ?? ""} className="h-8 rounded-lg border border-line-200 bg-white px-2 text-sm">
          <option value="">{t("bo.catalog.col.status")}</option>
          {(["draft", "published", "archived"] as const).map((s) => (
            <option key={s} value={s}>
              {t(`bo.catalog.status.${s}`)}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline">
          {t("bo.catalog.search")}
        </Button>
      </form>
      {error && <p className="rounded-lg bg-pomegranate-50 p-3 text-sm text-pomegranate-600">{error}</p>}
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-line-200 text-start text-xs text-ink-600">
            <tr>
              <th className="p-3 text-start font-medium">{t("bo.catalog.col.product")}</th>
              <th className="p-3 text-start font-medium">{t("bo.catalog.col.status")}</th>
              <th className="p-3 text-start font-medium">{t("bo.catalog.col.price")}</th>
              <th className="p-3 text-start font-medium">{t("bo.catalog.col.countries")}</th>
              <th className="p-3 text-start font-medium">{t("bo.catalog.col.updated")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-200">
            {rows.map((p) => {
              const thumb = p.thumb?.urls["320"]
              return (
                <tr key={p.id} className="hover:bg-surface-50">
                  <td className="p-3">
                    <Link href={`/admin/catalog/${p.id}`} className="flex items-center gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-100">
                        {thumb && <img src={`${publicApiBase()}${thumb}`} alt="" className="size-full object-cover" />}
                      </span>
                      <span>
                        <span className="block font-medium">{p.names[locale] ?? p.names.en ?? p.slug}</span>
                        <span className="block text-xs text-ink-400">{p.slug}</span>
                      </span>
                    </Link>
                  </td>
                  <td className="p-3">
                    <Badge variant={p.status === "published" ? "default" : "secondary"}>{t(`bo.catalog.status.${p.status}`)}</Badge>
                    {p.restricted && <Badge variant="destructive" className="ms-1">{t("bo.catalog.restricted")}</Badge>}
                  </td>
                  <td className="p-3 tabular-nums">{money(p.priceFrom)}</td>
                  <td className="p-3">{p.countries.join(", ") || "-"}</td>
                  <td className="p-3 text-xs text-ink-600">{p.updatedAt.slice(0, 10)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!error && rows.length === 0 && <p className="p-6 text-sm text-ink-600">{t("bo.catalog.empty")}</p>}
      </Card>
    </div>
  )
}
