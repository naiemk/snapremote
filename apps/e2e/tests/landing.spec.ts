import { expect, test, type Page } from "@playwright/test"

// Run with `pnpm e2e:landing` (playwright.landing.config.ts starts the built shop twice; "localhost" is the root host).
const NO_WA = "http://localhost:3200"
const WA = "http://localhost:3201"
const SHOTS = "/tmp/claude-1000/s/989765719886/scratchpad/landing-shots"
const SIZES = [
  { name: "mobile", width: 360, height: 740 },
  { name: "desktop", width: 1280, height: 800 },
]
const LANGS = ["fa", "en"] as const
const CHIPS = ["how", "delivery", "pay", "refund", "fresh", "notfound", "human"]

function watchConsole(page: Page) {
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`))
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text())
  })
  return errors
}
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

for (const size of SIZES) {
  for (const lang of LANGS) {
    test.describe(`${size.name} ${lang}`, () => {
      test.use({ viewport: { width: size.width, height: size.height }, locale: lang === "fa" ? "fa-IR" : "en-US", baseURL: NO_WA })

      test("pages: no overflow at 100% and 200% zoom, real links, no console errors, screenshots", async ({ page }) => {
        const errors = watchConsole(page)
        for (const path of ["/", "/request", "/contact"]) {
          await page.goto(`${path}${path.includes("?") ? "&" : "?"}lang=${lang}`)
          await expect(page.locator("html")).toHaveAttribute("dir", lang === "fa" ? "rtl" : "ltr")
          expect(await overflow(page), `overflow at ${path}`).toBeLessThanOrEqual(0)
          // 200% browser zoom is a viewport half as wide in CSS pixels.
          await page.setViewportSize({ width: Math.round(size.width / 2), height: Math.round(size.height / 2) })
          expect(await overflow(page), `overflow at 200% ${path}`).toBeLessThanOrEqual(0)
          await page.setViewportSize({ width: size.width, height: size.height })

          const hrefs = await page.locator("a").evaluateAll((els) => els.map((a) => a.getAttribute("href") ?? ""))
          for (const h of hrefs) expect(h, "link href").toMatch(/^(\/|\?lang=\w+|#[\w-]+|https?:\/\/|mailto:)/)
          expect(hrefs.filter((h) => h === "#" || h.startsWith("javascript:"))).toEqual([])
          for (const id of hrefs.filter((h) => /^#[\w-]+$/.test(h)).map((h) => h.slice(1))) {
            await expect(page.locator(`[id="${id}"]`), `anchor target ${id}`).toHaveCount(1)
          }
        }
        await page.goto(`/?lang=${lang}`)
        const sections = page.locator("main > section, main > div > section")
        const n = await sections.count()
        for (let i = 0; i < n; i++) await sections.nth(i).screenshot({ path: `${SHOTS}/home-${lang}-${size.name}-${String(i).padStart(2, "0")}.png` })
        await page.goto(`/request?lang=${lang}`)
        await page.screenshot({ path: `${SHOTS}/request-${lang}-${size.name}.png`, fullPage: true })
        await page.goto(`/contact?lang=${lang}`)
        await page.screenshot({ path: `${SHOTS}/contact-${lang}-${size.name}.png`, fullPage: true })
        expect(errors).toEqual([])
      })

      test("buttons and links are readable (contrast >= 4.5)", async ({ page }) => {
        await page.goto(`/?lang=${lang}`)
        await page.waitForTimeout(600)
        const bad = await page.evaluate(() => {
          const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
          const lum = ([r = 0, g = 0, b = 0]: number[]) => {
            const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
          }
          const bg = (el: Element) => {
            for (let e: Element | null = el; e; e = e.parentElement) {
              const cs = getComputedStyle(e)
              const img = cs.backgroundImage.match(/rgba?\([^)]*\)/)
              const c = parse(img ? img[0] : cs.backgroundColor)
              if (c.length >= 3 && (c[3] ?? 1) > 0.9) return c
            }
            return [255, 255, 255]
          }
          const out: string[] = []
          for (const el of Array.from(document.querySelectorAll(".lp-btn, .lp-chat-launch, .lp-gold, .lp-outline, .lp-ghost, .lp-soft, .lp-contact-card, .lp-chat-quick button, .lp-chat-form button"))) {
            const r = (el as HTMLElement).getBoundingClientRect()
            if (!r.width) continue
            const cs = getComputedStyle(el)
            const fg = parse(cs.color)
            const b = bg(el)
            const [a = 0, c = 0] = [lum(fg), lum(b)].sort((x, y) => y - x)
            const ratio = (a + 0.05) / (c + 0.05)
            if (ratio < 4.5) out.push(`${el.className} ${cs.color} on rgb(${b}) = ${ratio.toFixed(2)}`)
          }
          return out
        })
        expect(bad).toEqual([])
        for (const sel of [".lp-chat-launch", ".lp-actions .lp-btn:not(.lp-outline)"]) {
          const l = page.locator(sel).first()
          if (await l.isVisible()) await expect(l).toHaveCSS("color", "rgb(255, 255, 255)")
        }
      })

      test("menu toggle, chat chips, Esc", async ({ page }) => {
        const errors = watchConsole(page)
        await page.goto(`/?lang=${lang}`)
        const menu = page.locator("[data-track=lp-menu-toggle]")
        if (await menu.isVisible()) {
          await expect(menu).toHaveAttribute("aria-expanded", "false")
          await menu.click()
          await expect(menu).toHaveAttribute("aria-expanded", "true")
          await page.keyboard.press("Escape")
          await expect(menu).toHaveAttribute("aria-expanded", "false")
          await menu.click()
          await page.locator("#lp-menu a").first().click()
          await expect(menu).toHaveAttribute("aria-expanded", "false")
        }
        await page.goto(`/?lang=${lang}`)
        await page.locator("[data-track=lp-chat-open]").click()
        const panel = page.getByTestId("chat-panel")
        await expect(panel).toBeVisible()
        for (const id of CHIPS) {
          const log = panel.locator("[role=log]")
          const before = await log.locator(".lp-chat-msg").count()
          await panel.locator(`[data-track=lp-chat-chip-${id}]`).click()
          await expect(log.locator(".lp-chat-msg")).toHaveCount(before + 2)
        }
        expect(await overflow(page)).toBeLessThanOrEqual(0)
        await page.screenshot({ path: `${SHOTS}/chat-${lang}-${size.name}.png` })
        await panel.locator("input[name=q]").fill(lang === "fa" ? "ارسال چند روزه است" : "how long is delivery")
        await panel.locator("input[name=q]").press("Enter")
        await page.keyboard.press("Escape")
        await expect(panel).toBeHidden()
        expect(errors).toEqual([])
      })

      test("request form validation, success and error", async ({ page }) => {
        const errors = watchConsole(page)
        await page.goto(`/request?lang=${lang}`)
        const form = page.getByTestId("request-form")
        await form.locator("[data-track=lp-request-submit]").click()
        await expect(form.locator("input[name=productName]")).toHaveAttribute("aria-invalid", "true")
        await form.locator("input[name=productName]").fill("Saffron 5g")
        await form.locator("input[name=email]").fill("not-an-email")
        await form.locator("[data-track=lp-request-submit]").click()
        await expect(form.locator("input[name=email]")).toHaveAttribute("aria-invalid", "true")
        await form.locator("input[name=email]").fill("a@b.co")

        let body: Record<string, unknown> = {}
        await page.route("**/v1/product-requests", async (r) => {
          body = r.request().postDataJSON()
          expect(r.request().headers()["idempotency-key"]).toBeTruthy()
          await r.fulfill({ status: 500, contentType: "application/json", body: '{"error":{"code":"internal","message":"x"}}' })
        })
        await form.locator("[data-track=lp-request-submit]").click()
        await expect(page.locator(".lp-err-box")).toBeVisible()
        expect(body.productName).toBe("Saffron 5g")
        await page.unroute("**/v1/product-requests")
        await page.route("**/v1/product-requests", (r) => r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"11111111-1111-4111-8111-111111111111"}' }))
        await form.locator("[data-track=lp-request-submit]").click()
        await expect(page.getByTestId("request-ok")).toBeVisible()
        await page.screenshot({ path: `${SHOTS}/request-ok-${lang}-${size.name}.png` })
        expect(errors).toEqual([])
      })

      test("contact form", async ({ page }) => {
        await page.goto(`/contact?lang=${lang}`)
        const form = page.getByTestId("contact-form")
        await form.locator("[data-track=lp-contact-submit]").click()
        await expect(form.locator("textarea[name=message]")).toHaveAttribute("aria-invalid", "true")
        await form.locator("textarea[name=message]").fill("Hello there")
        await form.locator("input[name=email]").fill("a@b.co")
        await page.route("**/v1/contact", (r) => r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"11111111-1111-4111-8111-111111111111"}' }))
        await form.locator("[data-track=lp-contact-submit]").click()
        await expect(page.getByTestId("contact-ok")).toBeVisible()
      })
    })
  }
}

test.describe("host split", () => {
  test("root host redirects shop paths to APP_URL, keeps /v1 and healthz", async ({ request }) => {
    const r = await request.get(`${NO_WA}/p/x?a=1`, { maxRedirects: 0 })
    expect(r.status()).toBe(308)
    expect(r.headers()["location"]).toBe("https://app.example.test/p/x?a=1")
    expect((await request.get(`${NO_WA}/healthz`, { maxRedirects: 0 })).status()).toBe(200)
    expect((await request.get(`${NO_WA}/v1/catalog/none`, { maxRedirects: 0 })).status()).not.toBe(308)
  })

  test("whatsapp unset shows the coming-soon page, set redirects to wa.me", async ({ page, request }) => {
    const r0 = await request.get(`${NO_WA}/contact/whatsapp`, { maxRedirects: 0 })
    expect(r0.status()).toBe(200)
    await page.goto(`${NO_WA}/contact/whatsapp?lang=en`)
    await expect(page.locator("a[href^='mailto:support@khonevadeh.com']").first()).toBeVisible()
    const r1 = await request.get(`${WA}/contact/whatsapp?lang=en`, { maxRedirects: 0 })
    expect(r1.status()).toBe(302)
    const loc = r1.headers()["location"]!
    expect(loc).toMatch(/^https:\/\/wa\.me\/46701234567\?text=.+/)
    expect(loc).not.toMatch(/[ ]/)
    const fa = await request.get(`${WA}/contact/whatsapp?lang=fa`, { maxRedirects: 0 })
    expect(fa.headers()["location"]).toMatch(/text=%D8/)
  })
})
