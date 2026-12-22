import { DeliveryStep } from "../../../components/buy/checkout-steps"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("shop.checkout.title")}</h1>
      <DeliveryStep locale={locale} />
    </div>
  )
}
