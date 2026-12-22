import { CheckoutView } from "../../../components/buy/checkout-view"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("shop.checkout.title")}</h1>
      <CheckoutView locale={locale} />
    </div>
  )
}
