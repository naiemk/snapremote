import { ReviewsView } from "../../../components/buy/reviews-view"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { locale } = await getT()
  return <ReviewsView locale={locale} />
}
