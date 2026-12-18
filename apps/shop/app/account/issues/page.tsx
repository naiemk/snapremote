import { Suspense } from "react"
import { MyIssues } from "../../../components/buy/my-issues"
import { getLocale } from "../../../lib/locale"

export default async function Page() {
  const locale = await getLocale()
  return (
    <Suspense>
      <MyIssues locale={locale} />
    </Suspense>
  )
}
