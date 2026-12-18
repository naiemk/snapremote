import { SignInForm } from "./forms"
import { getT } from "../../lib/locale"

export default async function SignIn() {
  const { t } = await getT()
  return (
    <main className="mx-auto max-w-sm p-4">
      <SignInForm
        l={{ title: t("bo.signin.title"), email: t("bo.signin.email"), password: t("bo.signin.password"), submit: t("bo.signin.submit"), hint: t("bo.signin.hint"), invalid: t("bo.signin.invalid"), rate: t("bo.signin.rate") }}
      />
    </main>
  )
}
