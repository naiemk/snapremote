import { OrdersList } from "../../components/buy/orders-list"
import { getT } from "../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("shop.orders.title")}</h1>
      <OrdersList locale={locale} />
    </div>
  )
}
