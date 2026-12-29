import Link from "next/link"
import { Card, CardContent } from "@snapremote/ui"
import { getT } from "../../lib/locale"
import { REGIONS } from "../../lib/regions"

export default async function Onboarding() {
  const { t, locale } = await getT()
  const steps = ["step1", "step2", "step3"] as const
  const list = new Intl.ListFormat(locale === "fa" ? "fa-IR" : locale, { style: "long", type: "conjunction" }).format(REGIONS.map((r) => t(`region.${r}`)))
  const faq = ["1", "2", "3"] as const
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">{t("shop.onboarding.title")}</h1>
      <div className="grid gap-3 md:grid-cols-3">
        {steps.map((s) => (
          <Card key={s}>
            <CardContent className="space-y-1">
              <div className="font-semibold">{t(`shop.onboarding.${s}.title`)}</div>
              <p className="text-sm text-ink-600">{t(`shop.onboarding.${s}.body`)}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <section className="space-y-1" data-testid="onboarding-countries">
          <h2 className="font-semibold">{t("shop.onboarding.countries.title")}</h2>
          <p className="text-sm text-ink-600">{t("shop.onboarding.countries.body", { list })}</p>
      </section>
      <section className="space-y-1">
        <h2 className="font-semibold">{t("shop.onboarding.pay.title")}</h2>
        <p className="text-sm text-ink-600">{t("shop.onboarding.pay.body")}</p>
      </section>
      <section className="space-y-1">
        <h2 className="font-semibold">{t("shop.onboarding.refunds.title")}</h2>
        <p className="text-sm text-ink-600">
          {t("shop.onboarding.refunds.body")}{" "}
          <Link href="/policies/refunds" className="underline">{t("nav.refunds")}</Link>
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">{t("shop.onboarding.faq.title")}</h2>
        {faq.map((n) => (
          <details key={n} className="rounded-lg border border-line-200 px-3 py-2 text-sm">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">{t(`shop.onboarding.faq.q${n}`)}</summary>
            <p className="pb-2 text-ink-600">{t(`shop.onboarding.faq.a${n}`)}</p>
          </details>
        ))}
      </section>
    </div>
  )
}
