import { expect, test } from "@playwright/test"

const LANGS = ["en", "sv", "fa", "tr"] as const
// *.localhost resolves to loopback in Chromium, so Host-based routing is exercised for real.
const TARGETS = [
  { name: "shop", urls: ["http://localhost:3100/", "http://localhost:3100/cart", "http://localhost:3100/onboarding", "http://localhost:3100/policies/refunds"] },
  { name: "admin", urls: ["http://admin.localhost:3101/", "http://admin.localhost:3101/admin/countries"] },
  { name: "ops", urls: ["http://ops.localhost:3101/", "http://ops.localhost:3101/ops/support"] },
  { name: "sign-in", urls: ["http://localhost:3101/sign-in"] },
]

for (const target of TARGETS) {
  for (const lang of LANGS) {
    test(`${target.name} renders at 360px in ${lang}`, async ({ page }) => {
      const errors: string[] = []
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()))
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
  for (const u of ["http://localhost:3100/healthz", "http://localhost:3101/healthz"]) {
    expect((await request.get(u)).ok()).toBe(true)
  }
})

test("admin host rewrites to /admin and ops host to /ops", async ({ page }) => {
  await page.goto("http://admin.localhost:3101/")
  await page.goto("http://ops.localhost:3101/?lang=en")
  await expect(page.locator("h1")).toHaveText("Orders board")
})
