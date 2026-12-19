import { Suspense } from "react"
import { AccountSettings } from "../../../components/buy/account-settings"
import { getLocale } from "../../../lib/locale"

export default async function Page() {
  const locale = await getLocale()
  return (
    <Suspense>
      <AccountSettings locale={locale} />
    </Suspense>
  )
}
