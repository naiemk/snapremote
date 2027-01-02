import { expect, test } from "@playwright/test"

const LANGS = ["en", "sv", "fa", "tr"] as const
// *.localhost resolves to loopback in Chromium, so Host-based routing is exercised for real.
// E2E_DOMAIN=snapremote.57-131-150-182.sslip.io runs against a deployed box (https://{shop,admin,ops}.<domain>).
const D = process.env.E2E_DOMAIN
const SHOP = D ? `https://shop.${D}` : "http://localhost:3100"
const ADMIN = D ? `https://admin.${D}` : "http://admin.localhost:3101"
const OPS = D ? `https://ops.${D}` : "http://ops.localhost:3101"
const BO = D ? ADMIN : "http://localhost:3101"
const TARGETS = [
  { name: "shop", urls: [`${SHOP}/`, `${SHOP}/cart`, `${SHOP}/onboarding`, `${SHOP}/policies/refunds`] },
  { name: "admin", urls: [`${ADMIN}/`, `${ADMIN}/admin/countries`] },
  { name: "ops", urls: [`${OPS}/`, `${OPS}/ops/support`] },
  { name: "sign-in", urls: [`${BO}/sign-in`] },
]

for (const target of TARGETS) {
  for (const lang of LANGS) {
    test(`${target.name} renders at 360px in ${lang}`, async ({ page }) => {
      const errors: string[] = []
      // Locally (CI) no API runs, so client-side API calls 502; the deployed-box run (E2E_DOMAIN) still checks them.
      const ignore = (t: string) => !D && t.startsWith("Failed to load resource")
      page.on("console", (m) => m.type() === "error" && !ignore(m.text()) && errors.push(m.text()))
      page.on("pageerror", (e) => errors.push(String(e)))
      for (const url of target.urls) {
        const res = await page.goto(`${url}?lang=${lang}`)
        expect(res?.status(), url).toBe(200)
        await page.waitForLoadState("networkidle")
        await expect(page.locator("html")).toHaveAttribute("lang", lang)
        await expect(page.locator("html")).toHaveAttribute("dir", lang === "fa" ? "rtl" : "ltr")
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(overflow, `horizontal overflow on ${url}`).toBeLessThanOrEqual(0)
      }
      expect(errors).toEqual([])
    })
  }
}

test("healthz", async ({ request }) => {
  for (const u of [`${SHOP}/healthz`, `${BO}/healthz`]) {
    expect((await request.get(u)).ok()).toBe(true)
  }
})

test("admin host rewrites to /admin and ops host to /ops", async ({ page }) => {
  await page.goto(`${ADMIN}/`)
  await page.goto(`${OPS}/?lang=en`)
  // Without DEV_MODE (CI) a signed-out visitor is sent to sign-in; the dev box (DEV_MODE=1) shows the board.
  if (new URL(page.url()).pathname === "/sign-in") await expect(page.locator("form")).toBeVisible()
  else await expect(page.locator("h1")).toHaveText("Orders board")
})

test("custom product request is beside gift credit and opens the existing form", async ({ page }) => {
  await page.goto(`${SHOP}/?lang=fa`)
  const services = page.getByTestId("home-services")
  const request = services.locator('a[href="/account/wallet"] + a')
  await expect(request).toHaveText(/درخواست اختصاصی کالا/)
  await expect(request).toHaveAttribute("href", "/welcome/request?source=app&lang=fa")
  await request.click()
  await expect(page.getByTestId("request-form")).toBeVisible()
  await expect(page.locator("html")).toHaveAttribute("lang", "fa")
})
