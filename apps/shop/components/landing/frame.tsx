import type { ReactNode } from "react"
import { LogoMark } from "@snapremote/ui"
import { LOCALES, LOCALE_NAMES } from "@snapremote/i18n"
import { contactEmail, whatsappDigits } from "../../lib/hosts"
import { getLinks } from "../../lib/landing/links"
import type { Intent } from "../../lib/landing/bot"
import { getT } from "../../lib/locale"
import { Chat, type ChatStrings } from "./chat"
import { LandingHeader } from "./header"

const CHIPS: Intent[] = ["how", "delivery", "pay", "refund", "fresh", "notfound", "human"]

/** Header, footer and chatbot shared by every landing page. */
export async function LandingFrame({ children, current }: { children: ReactNode; current: "home" | "request" | "contact" }) {
  const { t, locale } = await getT()
  const L = await getLinks()
  const home = (hash: string) => `${L.home}${hash}`
  const wa = whatsappDigits() ? L.here("/contact/whatsapp") : null
  const email = contactEmail()

  const chat: ChatStrings = {
    name: t("landing.bot.name"), sub: t("landing.bot.sub"), open: t("landing.bot.open"), close: t("landing.bot.close"), log: t("landing.bot.log"),
    send: t("landing.bot.send"), ph: t("landing.bot.ph"), input: t("landing.bot.input"), note: t("landing.bot.note"), greet: t("landing.bot.greet"),
    you: t("landing.bot.you"), bot: t("landing.bot.bot"),
    chips: CHIPS.map((id) => ({ id, label: t(`landing.bot.c.${id}` as "landing.bot.c.how") })),
    answers: {
      how: t("landing.bot.a.how"), delivery: t("landing.bot.a.delivery"), pay: t("landing.bot.a.pay"), refund: t("landing.bot.a.refund"),
      fresh: t("landing.bot.a.fresh"), notfound: t("landing.bot.a.notfound"), human: t("landing.bot.a.human"), hello: t("landing.bot.a.hello"),
      thanks: t("landing.bot.a.thanks"), fallback: t("landing.bot.a.fallback"),
    },
    links: {
      notfound: t("landing.bot.a.notfound.link"), email: t("landing.bot.a.human.email"), wa: t("landing.bot.a.human.wa"),
      page: t("landing.bot.a.human.page"), req: t("landing.bot.a.fallback.req"), contact: t("landing.bot.a.fallback.contact"),
    },
  }

  const f = (key: Parameters<typeof t>[0], href: string, track: string) => ({ label: t(key), href, track })
  return (
    <div className="lp" data-landing={current}>
      <a className="lp-skip" href="#lp-main" data-track="lp-skip">{t("landing.nav.skip")}</a>
      <LandingHeader
        brand={t("landing.brand.name")}
        tag={t("landing.brand.tag")}
        homeHref={L.home}
        homeLabel={t("landing.nav.home")}
        navLabel={t("landing.nav.main")}
        menuOpen={t("landing.nav.menu")}
        menuClose={t("landing.nav.menuClose")}
        items={[
          { ...f("landing.nav.how", home("#how"), "lp-nav-how") },
          { ...f("landing.nav.products", home("#products"), "lp-nav-products") },
          { ...f("landing.nav.guide", home("#guide"), "lp-nav-guide") },
          { ...f("landing.nav.request", L.here("/request"), "lp-nav-request") },
          { ...f("landing.nav.contact", L.here("/contact"), "lp-nav-contact") },
        ]}
        login={f("landing.nav.login", L.shop("/account"), "lp-nav-login")}
        start={f("landing.nav.start", L.shop("/"), "lp-nav-start")}
        langs={LOCALES.map((c) => ({ code: c, name: LOCALE_NAMES[c], current: c === locale }))}
        langLabel={t("landing.nav.lang")}
      />
      <main id="lp-main" className="lp-main" tabIndex={-1}>{children}</main>
      <footer className="lp-footer">
        <div className="lp-wrap lp-foot-cols">
          <div>
            <a className="lp-brand" href={L.home} data-track="lp-foot-brand"><LogoMark size={42} className="lp-mark" /><span>{t("landing.brand.name")}</span></a>
            <p>{t("landing.foot.tag")}</p>
          </div>
          <FootCol title={t("landing.foot.c1")} links={[f("landing.foot.shop", L.shop("/"), "lp-foot-shop"), f("landing.foot.cart", L.shop("/cart"), "lp-foot-cart"), f("landing.foot.orders", L.shop("/orders"), "lp-foot-orders")]} />
          <FootCol title={t("landing.foot.c2")} links={[f("landing.foot.how", L.shop("/onboarding"), "lp-foot-how"), f("landing.foot.faq", home("#faq"), "lp-foot-faq"), f("landing.foot.guide", home("#guide"), "lp-foot-guide")]} />
          <FootCol
            title={t("landing.foot.c3")}
            links={[
              f("landing.foot.refunds", L.shop("/policies/refunds"), "lp-foot-refunds"),
              f("landing.foot.terms", L.shop("/policies/terms"), "lp-foot-terms"),
              f("landing.foot.privacy", L.shop("/policies/privacy"), "lp-foot-privacy"),
              f("landing.foot.track", L.shop("/account/issues"), "lp-foot-track"),
              f("landing.foot.request", L.here("/request"), "lp-foot-request"),
              f("landing.foot.contact", L.here("/contact"), "lp-foot-contact"),
            ]}
          />
        </div>
        <div className="lp-wrap lp-foot-bottom">
          <span>{t("landing.brand.name")}</span>
          <a className="lp-photo-credit" href="https://commons.wikimedia.org/wiki/File:Fresh_meat_placed_on_a_wooden_cutting_board.jpg" rel="noopener" target="_blank" data-track="lp-photo-credit">{t("landing.foot.photoCredit")}</a>
          <nav className="lp-langs" aria-label={t("landing.nav.lang")}>
            {LOCALES.map((c) => (
              <a key={c} href={`?lang=${c}`} lang={c} hrefLang={c} data-track={`lp-lang-${c}`} aria-current={c === locale ? "true" : undefined}>{LOCALE_NAMES[c]}</a>
            ))}
          </nav>
        </div>
      </footer>
      <Chat s={chat} requestHref={L.here("/request")} contactHref={L.here("/contact")} whatsappHref={wa} email={email} />
    </div>
  )
}

function FootCol({ title, links }: { title: string; links: { label: string; href: string; track: string }[] }) {
  return (
    <div>
      <h3>{title}</h3>
      {links.map((l) => (
        <a key={l.track} href={l.href} data-track={l.track}>{l.label}</a>
      ))}
    </div>
  )
}
