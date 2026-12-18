import { notFound } from "next/navigation"
import { ProductEditor } from "../../../../components/product-editor"
import { can, requireScope } from "../../../../lib/auth"
import { getT } from "../../../../lib/locale"
import { editorData } from "../../../../lib/editor-data"

export default async function EditProduct({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireScope("catalog:read")
  const { id } = await params
  const { locale } = await getT()
  const data = await editorData(id)
  if (!data.product && !data.fatal) notFound()
  return <ProductEditor {...data} lang={locale} write={can(staff, "catalog:write")} compliance={can(staff, "compliance:admin")} />
}
