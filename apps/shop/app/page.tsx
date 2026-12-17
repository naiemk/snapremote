import Link from "next/link"
import { Button, Card, CardContent } from "@snapremote/ui"
import { getT } from "../lib/locale"

export default async function Home() {
  const { t } = await getT()
  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-2xl bg-brand-50 p-5">
        <h1 className="text-2xl font-bold leading-tight text-brand-700">{t("shop.home.title")}</h1>
        <p className="text-sm text-ink-600">{t("shop.home.subtitle")}</p>
        <Button asChild>
          <Link href="/onboarding">{t("shop.home.cta")}</Link>
        </Button>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("shop.home.categories")}</h2>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} aria-hidden className="aspect-square rounded-2xl bg-surface-100" />
          ))}
        </div>
        <Card>
          <CardContent className="text-sm text-ink-600">{t("shop.home.categoriesPlaceholder")}</CardContent>
        </Card>
      </section>
    </div>
  )
}
