import { LandingFrame } from "../../../../components/landing/frame"
import { contactEmail } from "../../../../lib/hosts"
import { getLinks } from "../../../../lib/landing/links"
import { getT } from "../../../../lib/locale"

export const dynamic = "force-dynamic"

/** Shown at /contact/whatsapp while WHATSAPP_NUMBER is unset. No redirect, no broken link. */
export default async function WhatsappSoon() {
  const { t } = await getT()
  const L = await getLinks()
  const email = contactEmail()
  return (
    <LandingFrame current="contact">
      <div className="lp-wrap lp-page lp-soon">
        <h1>{t("landing.wa.soon.h")}</h1>
        <p className="lp-lead">{t("landing.wa.soon.p")}</p>
        <a className="lp-btn" href={`mailto:${email}`} data-track="lp-wa-email" dir="ltr">{email}</a>
        <a className="lp-btn lp-outline" href={L.here("/contact")} data-track="lp-wa-contact">{t("landing.contact.title")}</a>
      </div>
    </LandingFrame>
  )
}
