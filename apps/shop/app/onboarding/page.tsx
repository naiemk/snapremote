import { Card, CardContent } from "@snapremote/ui"
import { getT } from "../../lib/locale"

export default async function Onboarding() {
  const { t } = await getT()
  const steps = ["step1", "step2", "step3"] as const
  return (
    <div className="space-y-4">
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
    </div>
  )
}
