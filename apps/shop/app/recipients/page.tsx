import { RecipientsList } from "../../components/recipients/recipients-list"
import { getT } from "../../lib/locale"

export default async function Page() {
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("rcp.title")}</h1>
      <RecipientsList locale={locale} />
    </div>
  )
}
