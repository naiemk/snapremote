import { notFound } from "next/navigation"
import { Card, CardContent } from "@snapremote/ui"
import { AREAS, type Area } from "../lib/areas"
import { getT } from "../lib/locale"

export async function AreaPage({ area, slug }: { area: Area; slug?: string[] }) {
  const { t } = await getT()
  if (slug && slug.length > 1) notFound()
  const item = AREAS[area].items.find((i) => i.slug === (slug?.[0] ?? ""))
  if (!item) notFound()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(item.label)}</h1>
      <Card>
        <CardContent className="py-6 text-sm text-ink-600">{t("bo.placeholder")}</CardContent>
      </Card>
    </div>
  )
}
