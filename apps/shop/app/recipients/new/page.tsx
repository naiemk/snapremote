import { RecipientEdit } from "../../../components/recipients/recipient-edit"
import { getEnabledCountries } from "../../../lib/countries"
import { getT } from "../../../lib/locale"

export const dynamic = "force-dynamic"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("rcp.new")}</h1>
      <RecipientEdit locale={locale} enabledCountries={await getEnabledCountries()} />
    </div>
  )
}
