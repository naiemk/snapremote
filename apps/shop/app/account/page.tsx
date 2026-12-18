import Link from "next/link"
import { PlaceholderPage } from "../../components/page"
import { getT } from "../../lib/locale"

export default async function Page() {
  const { t } = await getT()
  return (
    <div className="space-y-4">
      <PlaceholderPage title={t("shop.account.title")} body={t("shop.account.body")} />
      <Link href="/recipients" className="inline-block text-sm font-medium text-brand-700 underline">{t("rcp.title")}</Link>
      <Link href="/account/subscriptions" className="inline-block text-sm font-medium text-brand-700 underline ms-4">{t("buy.subs.title")}</Link>
      <Link href="/account/wallet" className="inline-block text-sm font-medium text-brand-700 underline ms-4">{t("buy.wallet.link")}</Link>
      <Link href="/account/notifications" className="inline-block text-sm font-medium text-brand-700 underline ms-4">{t("buy.prefs.link")}</Link>
      <Link href="/account/reviews" className="inline-block text-sm font-medium text-brand-700 underline ms-4">{t("buy.reviews.link")}</Link>
      <Link href="/account/settings" className="inline-block text-sm font-medium text-brand-700 underline ms-4">{t("buy.acct.link")}</Link>
      <Link href="/account/referral" className="inline-block text-sm font-medium text-brand-700 underline ms-4">{t("buy.referral.link")}</Link>
    </div>
  )
}
