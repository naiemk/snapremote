import { Suspense } from "react"
import { PayOrder } from "../../../components/buy/pay-order"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("buy.subs.pay")}</h1>
      <Suspense>
        <PayOrder locale={locale} />
      </Suspense>
    </div>
  )
}
