import { LandingFrame } from "../../components/landing/frame"
import { Steps } from "../../components/landing/steps"
import { landingData } from "../../lib/landing/data"
import { getLinks } from "../../lib/landing/links"
import { getT } from "../../lib/locale"

export const dynamic = "force-dynamic"

export default async function Landing() {
  const { t, locale } = await getT()
  const L = await getLinks()
  const { categories, products, baskets } = await landingData(locale)

  const steps = [1, 2, 3].map((n) => ({
    t: t(`landing.how.s${n}.t` as "landing.how.s1.t"),
    d: t(`landing.how.s${n}.d` as "landing.how.s1.d"),
    title: t(`landing.how.m${n}.title` as "landing.how.m1.title"),
    rows: [1, 2, 3].map((r) => t(`landing.how.m${n}.r${r}` as "landing.how.m1.r1")),
    foot: t(`landing.how.m${n}.foot` as "landing.how.m1.foot"),
  }))

  return (
    <LandingFrame current="home">
      <section className="lp-hero">
        <div className="lp-wrap lp-hero-grid">
          <div className="lp-hero-copy">
            <div className="lp-kicker">{t("landing.hero.kicker")}</div>
            <h1>{t("landing.hero.h1a")}<br /><span>{t("landing.hero.h1b")}</span></h1>
            <p>{t("landing.hero.p")}</p>
            <div className="lp-hero-buttons">
              <a className="lp-btn lp-gold" href={L.shop("/")} data-track="lp-hero-shop">{t("landing.hero.cta")}</a>
              <a className="lp-btn lp-ghost" href="#how" data-track="lp-hero-how">{t("landing.hero.how")}</a>
            </div>
            <ul className="lp-hero-note">
              {[1, 2, 3].map((n) => <li key={n}>{t(`landing.hero.n${n}` as "landing.hero.n1")}</li>)}
            </ul>
            <a className="lp-hero-link" href={L.here("/request")} data-track="lp-hero-request">{t("landing.hero.request")}</a>
          </div>
          <div className="lp-hero-photo">
            <picture>
              <source media="(max-width: 650px)" srcSet="/landing/hero-800.webp" />
              <img src="/landing/hero.webp" width={1400} height={933} alt={t("landing.hero.alt")} fetchPriority="high" />
            </picture>
            <div className="lp-photo-label">
              <span className="lp-round" aria-hidden="true">+</span>
              <span><strong>{t("landing.hero.label1")}</strong><small>{t("landing.hero.label2")}</small></span>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-strip">
        <div className="lp-wrap lp-strip-grid">
          {[1, 2, 3].map((n) => (
            <div key={n} className="lp-strip-item">
              <span className="lp-round" aria-hidden="true">{n}</span>
              <span><b>{t(`landing.strip.${n}.t` as "landing.strip.1.t")}</b><small>{t(`landing.strip.${n}.d` as "landing.strip.1.d")}</small></span>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-quality" id="quality">
        <div className="lp-wrap">
          <div className="lp-quality-card">
            <div className="lp-quality-photos">
              <div className="lp-quality-photo lp-quality-main" style={{ backgroundImage: "url(/landing/tile-3.webp)" }} role="img" aria-label={t("landing.quality.alt")} />
              <div className="lp-quality-photo" style={{ backgroundImage: "url(/landing/meat-lamb.webp)" }} role="img" aria-label={t("landing.quality.altMeat")} />
              <div className="lp-quality-photo" style={{ backgroundImage: "url(/landing/meat-chicken.webp)" }} role="img" aria-label={t("landing.quality.altChicken")} />
            </div>
            <div className="lp-quality-copy">
              <h2>{t("landing.quality.h")}</h2>
              <p>{t("landing.quality.p")}</p>
              <div className="lp-points">{[1, 2, 3].map((n) => <span key={n}>{t(`landing.quality.pt${n}` as "landing.quality.pt1")}</span>)}</div>
              <p className="lp-tagline">{t("landing.quality.tag")}</p>
              <a className="lp-btn" href={L.shop("/")} data-track="lp-quality-shop">{t("landing.quality.cta")}</a>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-section" id="how">
        <div className="lp-wrap lp-center">
          <h2>{t("landing.how.h")}</h2>
          <p className="lp-lead">{t("landing.how.lead")}</p>
          <Steps steps={steps} label={t("landing.how.tabs")} />
        </div>
      </section>

      <section className="lp-section lp-catalog" id="products">
        <div className="lp-wrap">
          <div className="lp-section-head">
            <div>
              <h2>{t("landing.products.h")}</h2>
              <p className="lp-lead">{t("landing.products.lead")}</p>
            </div>
            <a className="lp-btn lp-outline" href={L.shop("/")} data-track="lp-products-shop">{t("landing.products.shop")}</a>
          </div>
          {categories.length > 0 && (
            <div className="lp-categories">
              {categories.map((c) => (
                <a key={c.slug} className="lp-category" href={L.shop(`/c/${encodeURIComponent(c.slug)}`)} data-track={`lp-category-${c.slug}`}>
                  {c.image ? <img className="lp-photo" src={c.image} alt="" loading="lazy" width={320} height={213} /> : <span className="lp-photo lp-photo-plain" aria-hidden="true" />}
                  <h3>{c.name}</h3>
                </a>
              ))}
            </div>
          )}
          <div className="lp-search-panel">
            <div>
              <h3>{t("landing.search.h")}</h3>
              <p>{t("landing.search.p")}</p>
            </div>
            <form action={L.shop("/search")} method="get" role="search" className="lp-search-form">
              <label className="lp-sr" htmlFor="lp-q">{t("landing.search.label")}</label>
              <input type="hidden" name="lang" value={locale} />
              <input id="lp-q" name="q" type="search" placeholder={t("landing.search.ph")} maxLength={100} autoComplete="off" />
              <button className="lp-btn" type="submit" data-track="lp-search-submit">{t("landing.search.btn")}</button>
            </form>
            <div className="lp-cant">
              <div><b>{t("landing.search.cant")}</b><span>{t("landing.search.cantP")}</span></div>
              <a className="lp-btn lp-outline" href={L.here("/request?source=landing")} data-track="lp-search-request">{t("landing.nav.request")}</a>
            </div>
          </div>
        </div>
      </section>

      {products.length > 0 && (
        <section className="lp-section" id="items">
          <div className="lp-wrap">
            <div className="lp-section-head">
              <div>
                <h2>{t("landing.prod.h")}</h2>
                <p className="lp-lead">{t("landing.prod.lead")}</p>
              </div>
              <a className="lp-btn lp-outline" href={L.shop("/search")} data-track="lp-products-all">{t("landing.prod.all")}</a>
            </div>
            <div className="lp-product-grid">
              {products.map((p) => (
                <a key={p.slug} className="lp-product" href={L.shop(`/p/${encodeURIComponent(p.slug)}`)} data-track="lp-product">
                  {p.image ? <img className="lp-photo" src={p.image} alt="" loading="lazy" width={320} height={213} /> : <span className="lp-photo lp-photo-plain" aria-hidden="true" />}
                  <h3>{p.name}</h3>
                  <p className="lp-price">{p.price}</p>
                  <span className="lp-more">{t("landing.prod.view")}</span>
                </a>
              ))}
            </div>
          </div>
        </section>
      )}

      {baskets.length > 0 && (
        <section className="lp-section lp-catalog" id="baskets">
          <div className="lp-wrap">
            <div className="lp-section-head">
              <div>
                <h2>{t("landing.baskets.h")}</h2>
                <p className="lp-lead">{t("landing.baskets.lead")}</p>
              </div>
              <a className="lp-btn lp-outline" href={L.shop("/")} data-track="lp-baskets-all">{t("landing.baskets.all")}</a>
            </div>
            <div className="lp-baskets">
              {baskets.map((b) => (
                <article key={b.slug} className="lp-basket">
                  <h3>{b.name}</h3>
                  <p>{b.description}</p>
                  <p className="lp-price">{b.price}</p>
                  <a className="lp-btn lp-soft" href={L.shop(`/packages/${encodeURIComponent(b.slug)}`)} data-track="lp-basket">{t("landing.baskets.view")}</a>
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="lp-section lp-trust">
        <div className="lp-wrap lp-center">
          <h2>{t("landing.trust.h")}</h2>
          <p className="lp-lead">{t("landing.trust.lead")}</p>
          <div className="lp-trust-grid">
            {[1, 2, 3].map((n) => (
              <article key={n}><h3>{t(`landing.trust.${n}.t` as "landing.trust.1.t")}</h3><p>{t(`landing.trust.${n}.d` as "landing.trust.1.d")}</p></article>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-section" id="about">
        <div className="lp-wrap lp-center">
          <h2>{t("landing.about.h")}</h2>
          <p className="lp-lead">{t("landing.about.lead")}</p>
          <div className="lp-cards3">
            {[1, 2, 3].map((n) => (
              <article key={n}><h3>{t(`landing.about.${n}.t` as "landing.about.1.t")}</h3><p>{t(`landing.about.${n}.d` as "landing.about.1.d")}</p></article>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-section lp-catalog" id="guide">
        <div className="lp-wrap lp-center">
          <h2>{t("landing.guide.h")}</h2>
          <p className="lp-lead">{t("landing.guide.lead")}</p>
          <div className="lp-cards3 lp-guides">
            {[1, 2, 3].map((n) => (
              <details key={n}>
                <summary data-track={`lp-guide-${n}`}>{t(`landing.guide.${n}.q` as "landing.guide.1.q")}</summary>
                <p>{t(`landing.guide.${n}.a` as "landing.guide.1.a")}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-section" id="faq">
        <div className="lp-wrap lp-center">
          <h2>{t("landing.faq.h")}</h2>
          <p className="lp-lead">{t("landing.faq.lead")}</p>
          <div className="lp-faq">
            {[1, 2, 3, 4, 5].map((n) => (
              <details key={n}>
                <summary data-track={`lp-faq-${n}`}>{t(`landing.faq.${n}.q` as "landing.faq.1.q")}</summary>
                <p>{t(`landing.faq.${n}.a` as "landing.faq.1.a")}</p>
                {n === 5 && <p><a href={L.shop("/policies/refunds")} data-track="lp-faq-refunds">{t("landing.faq.5.link")}</a></p>}
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-wrap lp-cta-wrap">
        <div className="lp-cta">
          <h2>{t("landing.cta.h")}</h2>
          <p>{t("landing.cta.p")}</p>
          <a className="lp-btn lp-gold" href={L.shop("/")} data-track="lp-cta-shop">{t("landing.cta.btn")}</a>
        </div>
      </section>
    </LandingFrame>
  )
}
