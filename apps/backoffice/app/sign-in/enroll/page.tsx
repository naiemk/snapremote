import { EnrollForm } from "../forms"
import { getT } from "../../../lib/locale"

export default async function Enroll() {
  const { t } = await getT()
  return (
    <main className="mx-auto max-w-sm p-4">
      <EnrollForm
        l={{
          title: t("bo.signin.enrollTitle"), intro: t("bo.signin.enrollIntro"), password: t("bo.signin.password"), start: t("bo.signin.enrollStart"),
          secret: t("bo.signin.secret"), open: t("bo.signin.openApp"), backup: t("bo.signin.backup"), backupHint: t("bo.signin.backupHint"),
          code: t("bo.signin.code"), verify: t("bo.signin.verify"), invalid: t("bo.signin.invalid"), badCode: t("bo.signin.badCode"), rate: t("bo.signin.rate"),
        }}
      />
    </main>
  )
}
