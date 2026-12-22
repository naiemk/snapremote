import { SavedAddresses } from "../../../components/buy/saved-addresses"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("shop.addr.title")}</h1>
      <p className="text-sm text-ink-600">{t("shop.addr.hint")}</p>
      <SavedAddresses locale={locale} />
    </div>
  )
}
