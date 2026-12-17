import Link from "next/link"
import { NOTIFICATION_TEMPLATES } from "@snapremote/schemas"
import { LOCALES } from "@snapremote/i18n"
import { getT } from "../../../../lib/locale"
import { apiFetch, type Preview } from "../../../../lib/api"

type SP = { template?: string; locale?: string }

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const { t } = await getT()
  const sp = await searchParams
  const template = NOTIFICATION_TEMPLATES.find((x) => x === sp.template) ?? NOTIFICATION_TEMPLATES[0]
  const locale = LOCALES.find((x) => x === sp.locale) ?? "en"
  let preview: Preview | null = null
  try {
    preview = await apiFetch<Preview>(`/v1/ops/notifications/preview?template=${template}&locale=${locale}`)
  } catch {
    preview = null
  }
  const link = "rounded border px-2 py-1 text-sm"
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.ntf.previews")}</h1>
      <nav className="flex flex-wrap gap-2">
        {NOTIFICATION_TEMPLATES.map((x) => (
          <Link key={x} href={`/ops/notifications/preview?template=${x}&locale=${locale}`} className={`${link} ${x === template ? "bg-brand-600 text-white" : "bg-white"}`}>{x}</Link>
        ))}
      </nav>
      <nav className="flex gap-2">
        {LOCALES.map((x) => (
          <Link key={x} href={`/ops/notifications/preview?template=${template}&locale=${x}`} className={`${link} ${x === locale ? "bg-brand-600 text-white" : "bg-white"}`}>{x}</Link>
        ))}
      </nav>
      {!preview ? (
        <p className="text-sm text-red-700">{t("bo.ntf.error")}</p>
      ) : (
        <>
          <p className="text-sm"><b>{t("bo.ntf.subject")}:</b> <span dir={preview.dir}>{preview.subject}</span></p>
          <iframe title={template} srcDoc={preview.html} sandbox="" className="h-[32rem] w-full max-w-2xl rounded-lg border border-line-200 bg-white" />
        </>
      )}
    </div>
  )
}
