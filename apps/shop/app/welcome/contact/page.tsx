import { LandingFrame } from "../../../components/landing/frame"
import { ContactForm, type ContactStrings } from "../../../components/landing/contact-form"
import { contactEmail, whatsappDigits } from "../../../lib/hosts"
import { getLinks } from "../../../lib/landing/links"
import { getT } from "../../../lib/locale"

export const dynamic = "force-dynamic"

export default async function ContactPage() {
  const { t, locale } = await getT()
  const L = await getLinks()
  const email = contactEmail()
  const s: ContactStrings = {
    name: t("landing.req.f.yourName"), email: t("landing.req.f.email"), whatsapp: t("landing.req.f.whatsapp"), message: t("landing.contact.f.message"),
    reach: t("landing.contact.f.reach"), submit: t("landing.contact.submit"), sending: t("landing.req.sending"), ok: t("landing.contact.ok"),
    error: t("landing.req.error"), errMessage: t("landing.contact.err.message"), errReach: t("landing.contact.err.reach"),
    errEmail: t("landing.req.err.email"), errWhatsapp: t("landing.req.err.whatsapp"), optional: t("landing.req.f.optional"),
  }
  return (
    <LandingFrame current="contact">
      <div className="lp-wrap lp-page">
        <nav className="lp-crumb" aria-label="breadcrumb">
          <a href={L.home} data-track="lp-crumb-home">{t("landing.nav.home")}</a>
          <span aria-hidden="true"> / </span>
          <span aria-current="page">{t("landing.contact.title")}</span>
        </nav>
        <div className="lp-contact">
          <div>
            <h1>{t("landing.contact.h")}</h1>
            <p className="lp-lead lp-start">{t("landing.contact.p")}</p>
            <a className="lp-contact-card" href={`mailto:${email}`} data-track="lp-contact-email">
              <b>{t("landing.contact.email")}</b><span dir="ltr">{email}</span>
            </a>
            {whatsappDigits() && (
              <a className="lp-contact-card" href={L.here("/contact/whatsapp")} data-track="lp-contact-whatsapp">
                <b>{t("landing.contact.whatsapp")}</b><span>{t("landing.contact.whatsappD")}</span>
              </a>
            )}
          </div>
          <div className="lp-request-form">
            <h2>{t("landing.contact.form.h")}</h2>
            <ContactForm s={s} locale={locale} />
          </div>
        </div>
      </div>
    </LandingFrame>
  )
}
