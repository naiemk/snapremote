import type { ReactNode } from "react"
import { dir } from "@snapremote/i18n"
import { redirect } from "next/navigation"
import { Button } from "@snapremote/ui"
import { AREAS, type Area } from "../lib/areas"
import { can, requireStaff } from "../lib/auth"
import { signOut } from "../app/sign-in/actions"
import { getT } from "../lib/locale"
import { MobileMenu, SideLinks, type SideItem } from "./side-links"
import { LangSwitch } from "./switchers"

export async function AreaShell({ area, children }: { area: Area; children: ReactNode }) {
  const { locale, t } = await getT()
  const cfg = AREAS[area]
  const staff = await requireStaff()
  if (!can(staff, ...cfg.enter)) redirect("/forbidden")
  const items: SideItem[] = cfg.items.filter((i) => !i.scopes || can(staff, ...i.scopes)).map((i) => ({ href: i.slug ? `/${area}/${i.slug}` : `/${area}`, label: t(i.label), icon: i.icon }))
  const title = `${t("brand.name")} · ${t(cfg.title)}`
  return (
    <div className="flex min-h-svh bg-surface-50">
      <aside className="hidden w-60 shrink-0 border-e border-line-200 bg-white md:block">
        <div className="flex h-14 items-center gap-2 border-b border-line-200 px-4 font-semibold">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-sm text-white">S</span>
          <span className="truncate">{title}</span>
        </div>
        <SideLinks items={items} />
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line-200 bg-white/95 px-3 backdrop-blur">
          <MobileMenu items={items} title={title} menuLabel={t("bo.menu")} rtl={dir(locale) === "rtl"} />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold md:hidden">{t(cfg.title)}</span>
          <div className="ms-auto flex items-center gap-2">
            <span className="hidden max-w-40 truncate text-xs text-ink-600 sm:inline" data-testid="staff-email">{staff.email}</span>
            <LangSwitch locale={locale} label={t("lang.label")} />
            <form action={signOut}>
              <Button type="submit" variant="outline" size="sm">{t("bo.auth.signOut")}</Button>
            </form>
          </div>
        </header>
        <main className="p-4">{children}</main>
      </div>
    </div>
  )
}
