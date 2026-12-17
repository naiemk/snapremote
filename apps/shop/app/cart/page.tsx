import { PlaceholderPage } from "../../components/page"
import { getT } from "../../lib/locale"

export default async function Page() {
  const { t } = await getT()
  return <PlaceholderPage title={t("shop.cart.title")} body={t("shop.cart.empty")} />
}
