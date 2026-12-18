import Link from "next/link"
import type { PublicContentPage } from "@snapremote/schemas"
import { ProductCard } from "./product-card"
import type { Locale } from "@snapremote/i18n"
import type { getT } from "../lib/locale"

type Translate = Awaited<ReturnType<typeof getT>>["t"]

export function ContentView({ page, locale, t }: { page: PublicContentPage; locale: Locale; t: Translate }) {
  const deadline = page.deadlineAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(page.deadlineAt))
    : null
  return (
    <article className="space-y-5">
      <nav className="text-xs text-ink-600">
        <Link href="/">{t("nav.home")}</Link> / <span>{page.title}</span>
      </nav>
      <header className="space-y-2 rounded-2xl bg-brand-50 p-5">
        {page.heroEmoji && <div className="text-4xl" aria-hidden>{page.heroEmoji}</div>}
        <h1 className="break-words text-2xl font-bold leading-tight text-brand-700">{page.title}</h1>
        {page.summary && <p className="text-sm text-ink-600">{page.summary}</p>}
        {deadline && <span className="inline-block rounded-full bg-white px-3 py-1 text-xs font-medium text-brand-700">{t("shop.occ.orderBy", { date: deadline })}</span>}
      </header>
      {page.body.map((para, i) => (
        <p key={i} className="break-words text-sm leading-relaxed">{para}</p>
      ))}
      {page.kind === "occasion" && (
        <section className="space-y-3">
          {page.products.length === 0 ? (
            <p className="text-sm text-ink-600">{t("shop.occ.noProducts")}</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {page.products.map((p) => (
                <ProductCard key={p.id} p={p} locale={locale} noPhoto={t("shop.catalog.noPhoto")} />
              ))}
            </div>
          )}
        </section>
      )}
    </article>
  )
}
