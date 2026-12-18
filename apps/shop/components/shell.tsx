import Link from "next/link"
import { cookies } from "next/headers"
import type { ReactNode } from "react"
import { COUNTRY_COOKIE, COUNTRY_CODES, getEnabledCountries } from "../lib/countries"
import { getT } from "../lib/locale"
import { BottomNav, TopNav, type NavItem } from "./nav-links"
import { CountryPicker, LangSwitch } from "./switchers"

export async function Shell({ children }: { children: ReactNode }) {
  const { locale, t } = await getT()
  const countries = await getEnabledCountries()
  const initial = (await cookies()).get(COUNTRY_COOKIE)?.value
  const names = Object.fromEntries(COUNTRY_CODES.map((c) => [c, t(`country.${c}`)]))
  const items: NavItem[] = [
    { href: "/", label: t("nav.home"), icon: "home" },
    { href: "/onboarding", label: t("nav.howItWorks"), icon: "info" },
    { href: "/cart", label: t("nav.cart"), icon: "cart" },
    { href: "/orders", label: t("nav.orders"), icon: "orders" },
    { href: "/account", label: t("nav.account"), icon: "account" },
  ]
  return (
    <div className="min-h-svh bg-surface-50">
      <header className="sticky top-0 z-30 border-b border-line-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-3 sm:px-4">
          <Link href="/" className="flex shrink-0 items-center gap-1.5 font-bold tracking-tight text-brand-700">
            <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-sm text-white">S</span>
            <span className="hidden min-[400px]:inline">{t("brand.name")}</span>
          </Link>
          <TopNav items={items} label={t("nav.main")} />
          <div className="ms-auto flex items-center gap-1">
            <CountryPicker countries={countries} names={names} label={t("country.label")} initial={initial} />
            <LangSwitch locale={locale} label={t("lang.label")} />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-4 pb-28 md:pb-12">
        {children}
        <footer className="mt-10 flex flex-wrap gap-x-4 gap-y-1 border-t border-line-200 pt-4 text-xs text-ink-600">
          <Link href="/search">{t("nav.search")}</Link>
          <Link href="/onboarding">{t("nav.howItWorks")}</Link>
          <Link href="/policies/refunds">{t("nav.refunds")}</Link>
          <Link href="/policies/terms">{t("nav.terms")}</Link>
          <Link href="/policies/privacy">{t("nav.privacy")}</Link>
        </footer>
      </main>
      <BottomNav items={items} label={t("nav.main")} />
    </div>
  )
}
