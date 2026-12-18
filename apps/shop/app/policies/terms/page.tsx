import { getT } from "../../../lib/locale"

export default async function Page() {
  const { t } = await getT()
  return (
    <article className="max-w-prose space-y-3 text-sm leading-6">
      <h1 className="text-xl font-semibold">{t("compliance.terms.title")}</h1>
      <p className="text-xs text-ink-600">{t("compliance.draftNotice")}</p>
      <p>{t("compliance.terms.p1")}</p>
      <p>{t("compliance.terms.p2")}</p>
      <p>{t("compliance.terms.p3")}</p>
      <p>{t("compliance.terms.p4")}</p>
    </article>
  )
}
