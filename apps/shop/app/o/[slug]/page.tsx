import { notFound } from "next/navigation"
import { ContentView } from "../../../components/content-view"
import { getCountry } from "../../../lib/catalog"
import { getContent } from "../../../lib/content"
import { getT } from "../../../lib/locale"

export default async function ContentRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { locale, t } = await getT()
  const country = await getCountry(locale)
  const page = await getContent(country, locale, "occasion", slug).catch(() => null)
  if (!page) notFound()
  return <ContentView page={page} locale={locale} t={t} />
}
