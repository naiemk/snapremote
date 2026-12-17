import { PlaceholderPage } from "../../components/page"
import { getT } from "../../lib/locale"

export default async function Page() {
  const { t } = await getT()
  return <PlaceholderPage title={t("shop.checkout.title")} body={t("shop.checkout.body")} />
}
