import { ConfirmForm } from "../../../components/recipients/confirm-form"
import { getT } from "../../../lib/locale"

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const }

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { t, locale } = await getT()
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-xl font-semibold">{t("confirm.title")}</h1>
      <ConfirmForm locale={locale} token={(await params).token} />
    </div>
  )
}
