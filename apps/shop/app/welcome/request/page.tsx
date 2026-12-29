import { LandingFrame } from "../../../components/landing/frame"
import { RequestForm, type RequestStrings } from "../../../components/landing/request-form"
import { requestCountries } from "../../../lib/landing/data"
import { getLinks } from "../../../lib/landing/links"
import { getT } from "../../../lib/locale"
import { REQUEST_SOURCES, type RequestSource } from "../../../lib/requests"

export const dynamic = "force-dynamic"

export default async function RequestPage({ searchParams }: { searchParams: Promise<{ q?: string; source?: string }> }) {
  const sp = await searchParams
  const { t, locale } = await getT()
  const L = await getLinks()
  const query = (sp.q ?? "").trim().slice(0, 100)
  const source: RequestSource = REQUEST_SOURCES.includes(sp.source as RequestSource) && sp.source !== "contact" ? (sp.source as RequestSource) : "landing"
  const { countries, defaultCountry } = requestCountries(locale, (c) => t(`landing.req.region.${c}` as "landing.req.region.NA"))
  const s: RequestStrings = {
    name: t("landing.req.f.name"), details: t("landing.req.f.details"), qty: t("landing.req.f.qty"), country: t("landing.req.f.region"),
    yourName: t("landing.req.f.yourName"), email: t("landing.req.f.email"), whatsapp: t("landing.req.f.whatsapp"), hint: t("landing.req.f.whatsappHint"),
    optional: t("landing.req.f.optional"), submit: t("landing.req.submit"), sending: t("landing.req.sending"), okH: t("landing.req.ok.h"),
    okP: t("landing.req.ok.p"), again: t("landing.req.again"), error: t("landing.req.error"), errName: t("landing.req.err.name"),
    errQty: t("landing.req.err.qty"), errEmail: t("landing.req.err.email"), errWhatsapp: t("landing.req.err.whatsapp"), errFix: t("landing.req.err.fix"),
  }
  return (
    <LandingFrame current="request">
      <div className="lp-wrap lp-page">
        <nav className="lp-crumb" aria-label="breadcrumb">
          <a href={L.home} data-track="lp-crumb-home">{t("landing.nav.home")}</a>
          <span aria-hidden="true"> / </span>
          <span aria-current="page">{t("landing.req.crumb")}</span>
        </nav>
        <div className="lp-request">
          <div className="lp-request-intro">
            <h1>{t("landing.req.h")}</h1>
            <p>{t("landing.req.intro")}</p>
            <h2>{t("landing.req.ex.h")}</h2>
            <ul className="lp-examples">
              {[1, 2, 3].map((n) => (
                <li key={n}><b>{t(`landing.req.ex${n}` as "landing.req.ex1")}</b><small>{t(`landing.req.ex${n}d` as "landing.req.ex1d")}</small></li>
              ))}
            </ul>
            <p className="lp-flow">{t("landing.req.flow")}</p>
            <p className="lp-caveat">{t("landing.req.caveat")}</p>
          </div>
          <div className="lp-request-form">
            <h2>{t("landing.req.form.h")}</h2>
            <p className="lp-sub">{t("landing.req.form.sub")}</p>
            <RequestForm s={s} locale={locale} countries={countries} defaultCountry={defaultCountry} source={source} query={query} />
          </div>
        </div>
      </div>
    </LandingFrame>
  )
}
