import { CodeForm } from "../forms"
import { getT } from "../../../lib/locale"

export default async function Code() {
  const { t } = await getT()
  return (
    <main className="mx-auto max-w-sm p-4">
      <CodeForm l={{ title: t("bo.signin.codeTitle"), label: t("bo.signin.code"), submit: t("bo.signin.verify"), hint: t("bo.signin.codeHint"), error: t("bo.signin.badCode"), rate: t("bo.signin.rate") }} />
    </main>
  )
}
