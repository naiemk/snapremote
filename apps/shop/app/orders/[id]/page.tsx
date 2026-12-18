import { Suspense } from "react"
import { OrderDetail } from "../../../components/buy/order-detail"
import { getLocale } from "../../../lib/locale"

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const locale = await getLocale()
  return (
    <Suspense>
      <OrderDetail locale={locale} id={id} />
    </Suspense>
  )
}
