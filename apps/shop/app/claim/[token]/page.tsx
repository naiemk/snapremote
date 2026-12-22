import { ClaimOrders } from "../../../components/buy/claim-orders"
import { getT } from "../../../lib/locale"

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const }

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { locale } = await getT()
  return <ClaimOrders locale={locale} token={(await params).token} />
}
