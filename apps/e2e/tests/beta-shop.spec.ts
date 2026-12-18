import { expect, test } from "@playwright/test"
import { SHOP } from "./helpers/checkout.js"

// Public beta pages: how-it-works and refund policy, in every language, at 360 px. No sign-in needed.
test.use({ viewport: { width: 360, height: 780 } })

for (const lang of ["en", "sv", "fa", "tr"] as const) {
  test(`onboarding and refund policy render without horizontal scroll (${lang})`, async ({ page }) => {
    await page.goto(`${SHOP}/onboarding?lang=${lang}`)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await expect(page.locator("details")).toHaveCount(3)
    if (lang === "en") await expect(page.locator("body")).not.toContainText("Iran")
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)

    await page.goto(`${SHOP}/policies/refunds?lang=${lang}`)
    await expect(page.locator("article p")).toHaveCount(5)
    expect(await page.evaluate(() => document.documentElement.dir)).toBe(lang === "fa" ? "rtl" : "ltr")
  })
}
