import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@snapremote/ui"
import { getT } from "../../lib/locale"

// Form only; posts to the API auth endpoint. Wired to real sessions in a later PR.
export default async function SignIn() {
  const { t } = await getT()
  const action = `${(process.env.API_URL ?? "").replace(/\/$/, "")}/v1/auth`
  return (
    <main className="mx-auto max-w-sm p-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("bo.signin.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form method="post" action={action} className="space-y-3">
            <label className="block space-y-1 text-sm">
              <span>{t("bo.signin.email")}</span>
              <Input name="email" type="email" autoComplete="username" required />
            </label>
            <label className="block space-y-1 text-sm">
              <span>{t("bo.signin.password")}</span>
              <Input name="password" type="password" autoComplete="current-password" required />
            </label>
            <Button type="submit" className="w-full">
              {t("bo.signin.submit")}
            </Button>
            <p className="text-xs text-ink-600">{t("bo.signin.hint")}</p>
          </form>
        </CardContent>
      </Card>
    </main>
  )
}
