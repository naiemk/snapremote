import { CartView } from "../../components/buy/cart-view"
import { getT } from "../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("shop.cart.title")}</h1>
      <CartView locale={locale} />
    </div>
  )
}
