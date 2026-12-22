import { FamilyHub } from "../../components/buy/family-hub"
import { getT } from "../../lib/locale"

export default async function Page() {
  const { locale } = await getT()
  return <FamilyHub locale={locale} />
}
