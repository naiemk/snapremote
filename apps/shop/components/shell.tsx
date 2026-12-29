import Link from "next/link"
import type { ReactNode } from "react"
import { LogoMark } from "@snapremote/ui"
import { REGIONS, getRegion } from "../lib/regions"
import { getCountry } from "../lib/catalog"
import { getT } from "../lib/locale"
import { BottomNav, TopNav, type NavItem } from "./nav-links"
import { CartBoot } from "./hm/cart-boot"
import { DeliveryPicker } from "./hm/delivery-picker"
import { HeaderSearch } from "./hm/header-search"
import { SigninBar } from "./hm/signin-bar"
import { LangSwitch, RegionPicker } from "./switchers"

export async function Shell({ children }: { children: ReactNode }) {
  const { locale, t } = await getT()
  const deliverCountry = await getCountry(locale)
  const region = await getRegion(locale)
  const names = Object.fromEntries(REGIONS.map((r) => [r, t(`region.${r}`)]))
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
              <LogoMark size={28} />
              <span>{t("brand.name")}</span>
            </Link>
            <TopNav items={items} label={t("nav.main")} />
            <div className="min-w-0 flex-1 md:ms-6 md:flex-none">
              <DeliveryPicker locale={locale} labels={{ deliverTo: t("shop.hm.deliverTo"), choose: t("shop.hm.chooseAddress"), manage: t("shop.hm.manageAddresses"), close: t("shop.hm.close") }} />
            </div>
            <div className="ms-auto flex shrink-0 [&_button]:px-2 items-center gap-1">
              <RegionPicker regions={REGIONS} names={names} label={t("region.label")} value={region} />
              <LangSwitch locale={locale} label={t("lang.label")} />
            </div>
          </div>
          <HeaderSearch placeholder={t("shop.hm.search")} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-4 pb-[calc(10rem+env(safe-area-inset-bottom))] md:pb-12">
        {children}
        <footer className="mt-10 flex flex-wrap gap-x-4 gap-y-1 border-t border-line-200 pt-4 text-xs text-ink-600">
          <Link href="/search">{t("nav.search")}</Link>
          <Link href="/onboarding">{t("nav.howItWorks")}</Link>
          <Link href="/policies/refunds">{t("nav.refunds")}</Link>
          <Link href="/policies/terms">{t("nav.terms")}</Link>
          <Link href="/policies/privacy">{t("nav.privacy")}</Link>
          <a href="https://db-ip.com" rel="noopener noreferrer">{t("legal.geoip")}</a>
        </footer>
      </main>
      <SigninBar labels={{ text: t("shop.hm.signinBar"), button: t("shop.hm.signinBtn"), dismiss: t("shop.hm.dismiss") }} />
      <BottomNav items={tabs} label={t("nav.main")} />
      <CartBoot country={deliverCountry} region={region} labels={{ error: t("shop.hm.error"), mismatch: t("shop.hm.mismatch"), rebased: t("shop.hm.rebased"), rate_limited: t("shop.hm.rateLimited") }} />
    </div>
  )
}
