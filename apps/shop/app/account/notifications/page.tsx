import { Suspense } from "react"
import { NotificationPrefs } from "../../../components/buy/notification-prefs"
import { getLocale } from "../../../lib/locale"

export default async function Page() {
  const locale = await getLocale()
  return (
    <Suspense>
      <NotificationPrefs locale={locale} />
    </Suspense>
  )
}
