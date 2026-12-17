import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@snapremote/ui"
import { getT } from "../lib/locale"
import { LangSwitch } from "../components/switchers"

/** Shown on localhost only; admin.* and ops.* hosts are rewritten to their area by middleware. */
export default async function Picker() {
  const { locale, t } = await getT()
  return (
    <main className="mx-auto max-w-md space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t("bo.picker.title")}</h1>
        <LangSwitch locale={locale} label={t("lang.label")} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <Link className="text-brand-700 underline" href="/admin">
              {t("bo.picker.admin")}
            </Link>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Link className="text-brand-700 underline" href="/ops">
            {t("bo.picker.ops")}
          </Link>
        </CardContent>
      </Card>
      <Link className="text-sm text-ink-600 underline" href="/sign-in">
        {t("bo.signIn")}
      </Link>
    </main>
  )
}
