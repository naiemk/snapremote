import { CryptoInvoiceView } from "../../../../components/buy/crypto-invoice"
import { getT } from "../../../../lib/locale"

export default async function Page({ params }: { params: Promise<{ providerId: string }> }) {
  const { providerId } = await params
  const { t, locale } = await getT()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("buy.crypto.title")}</h1>
      <CryptoInvoiceView locale={locale} providerId={providerId} />
    </div>
  )
}
