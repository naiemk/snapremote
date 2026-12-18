import { ReferralView } from "../../../components/buy/referral-view"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { locale } = await getT()
  return <ReferralView locale={locale} />
}
