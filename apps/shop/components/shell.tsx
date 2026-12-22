import Link from "next/link"
import { cookies } from "next/headers"
import type { ReactNode } from "react"
import { COUNTRY_COOKIE, COUNTRY_CODES, getEnabledCountries } from "../lib/countries"
import type { DeliveryCountry } from "@snapremote/schemas/addresses"
import { getCountry } from "../lib/catalog"
import { getT } from "../lib/locale"
import { BottomNav, TopNav, type NavItem } from "./nav-links"
import { CartBoot } from "./hm/cart-boot"
import { DeliveryPicker } from "./hm/delivery-picker"
import { HeaderSearch } from "./hm/header-search"
import { SigninBar } from "./hm/signin-bar"
import { CountryPicker, LangSwitch } from "./switchers"

export async function Shell({ children }: { children: ReactNode }) {
  const { locale, t } = await getT()
  const deliverCountry = await getCountry(locale)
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
  const tabs: NavItem[] = [
    { href: "/", label: t("nav.home"), icon: "home" },
    { href: "/orders", label: t("nav.orders"), icon: "orders" },
    { href: "/cart", label: t("nav.cart"), icon: "cart" },
    { href: "/account", label: t("nav.profile"), icon: "account" },
  ]
  return (
    <div className="min-h-svh bg-surface-50">
      <header className="sticky top-0 z-30 border-b border-line-200 bg-white">
        <div className="mx-auto max-w-6xl space-y-2 px-4 pt-2 pb-3">
          <div className="flex items-center gap-2">
            <Link href="/" className="hidden shrink-0 items-center gap-1.5 font-bold tracking-tight text-brand-700 md:flex">
              <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-sm text-white">S</span>
              <span>{t("brand.name")}</span>
            </Link>
            <TopNav items={items} label={t("nav.main")} />
            <div className="min-w-0 flex-1 md:ms-6 md:flex-none">
              <DeliveryPicker locale={locale} country={(deliverCountry ?? "US") as DeliveryCountry} labels={{ deliverTo: t("shop.hm.deliverTo"), choose: t("shop.hm.chooseRecipient"), title: t("shop.hm.pickerTitle"), hint: t("shop.hm.pickerHint"), addRecipient: t("shop.hm.addRecipient"), close: t("shop.hm.close") }} />
            </div>
            <div className="ms-auto flex shrink-0 [&_button]:px-2 items-center gap-1">
              <CountryPicker countries={countries} names={names} label={t("country.label")} initial={initial} />
              <LangSwitch locale={locale} label={t("lang.label")} />
            </div>
          </div>
          <HeaderSearch placeholder={t("shop.hm.search")} />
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
      <SigninBar labels={{ text: t("shop.hm.signinBar"), button: t("shop.hm.signinBtn"), dismiss: t("shop.hm.dismiss") }} />
      <BottomNav items={tabs} label={t("nav.main")} />
      <CartBoot labels={{ noAddress: t("shop.hm.noAddress"), noDates: t("shop.hm.noDates"), error: t("shop.hm.error") }} />
    </div>
  )
}
