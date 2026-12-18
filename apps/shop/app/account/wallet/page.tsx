import { WalletView } from "../../../components/buy/wallet-view"
import { getT } from "../../../lib/locale"

export default async function Page() {
  const { locale } = await getT()
  return <WalletView locale={locale} />
}
