import Link from "next/link"
import { Card, CardContent } from "@snapremote/ui"
import { getT } from "../../../../lib/locale"
import { requireScope } from "../../../../lib/auth"
import { ProductForm } from "../../../../components/product-form"
import { createProduct } from "../actions"

export default async function NewProduct() {
  await requireScope("catalog:write")
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <Link href="/admin/catalog" className="text-xs text-ink-600">{t("bo.catalog.back")}</Link>
      <h1 className="text-xl font-semibold">{t("bo.catalog.new")}</h1>
      <Card>
        <CardContent className="py-4">
          <ProductForm action={createProduct} lang={locale} submit={t("bo.catalog.create")} withSlug />
        </CardContent>
      </Card>
    </div>
  )
}
