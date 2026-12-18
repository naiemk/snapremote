import { Suspense } from "react"
import { MySubscriptions } from "../../../components/buy/my-subscriptions"
import { getLocale } from "../../../lib/locale"

export default async function Page() {
  const locale = await getLocale()
  return (
    <Suspense>
      <MySubscriptions locale={locale} />
    </Suspense>
  )
}
