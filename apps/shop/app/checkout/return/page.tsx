import { Suspense } from "react"
import { PaymentReturn } from "../../../components/buy/payment-return"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("buy.return.working")}</h1>
      <Suspense>
        <PaymentReturn locale={locale} />
      </Suspense>
    </div>
  )
}
