import { NewAddress } from "../../../../components/buy/address-new"
import { getCountry } from "../../../../lib/catalog"
import { getT } from "../../../../lib/locale"

export const dynamic = "force-dynamic"

export default async function Page() {
  const { t, locale } = await getT()
  const country = await getCountry(locale)
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("shop.addr.newTitle")}</h1>
      {country ? <NewAddress locale={locale} country={country} countryName={t(`country.${country}`)} /> : <p className="text-sm text-ink-600">{t("shop.hm.error")}</p>}
    </div>
  )
}
