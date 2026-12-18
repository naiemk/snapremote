import { Suspense } from "react"
import { ReportProblem } from "../../../../components/buy/report-problem"
import { getLocale } from "../../../../lib/locale"

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const locale = await getLocale()
  return (
    <Suspense>
      <ReportProblem locale={locale} id={id} />
    </Suspense>
  )
}
