import Link from "next/link"
import { getT } from "../../lib/locale"

export default async function Forbidden() {
  const { t } = await getT()
  return (
    <main className="mx-auto max-w-sm space-y-3 p-6 text-center">
      <h1 className="text-xl font-semibold">{t("bo.auth.forbidden")}</h1>
      <p className="text-sm text-ink-600">{t("bo.auth.forbiddenHint")}</p>
      <Link href="/" className="text-sm text-brand-700 underline">{t("bo.auth.home")}</Link>
    </main>
  )
}
