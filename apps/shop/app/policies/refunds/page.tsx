import { getT } from "../../../lib/locale"

export default async function Refunds() {
  const { t } = await getT()
  return (
    <article className="max-w-prose space-y-3 text-sm leading-6">
      <h1 className="text-xl font-semibold">{t("shop.refunds.title")}</h1>
      <p>{t("shop.refunds.p1")}</p>
      <p>{t("shop.refunds.p2")}</p>
      <p>{t("shop.refunds.p3")}</p>
      <p>{t("shop.refunds.p4")}</p>
      <p>{t("shop.refunds.p5")}</p>
    </article>
  )
}
