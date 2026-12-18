import { expect, test } from "@playwright/test"
import { SHOP } from "./helpers/checkout.js"

// Shop search at 360 px: finds a seeded product, and shows the request form when nothing matches.
test.use({ viewport: { width: 360, height: 780 } })

test("search finds a seeded product and handles zero results", async ({ page }) => {
  await page.goto(`${SHOP}/?lang=en`)
  const first = page.locator('a[href^="/p/"]').first()
  if ((await first.count()) === 0) test.skip(true, "no seeded catalog on this host")
  const name = ((await first.innerText()).split("\n").find((l) => /[A-Za-z]{4}/.test(l)) ?? "").trim()
  test.skip(!name, "no product name to search for")

  await page.goto(`${SHOP}/search?lang=en&q=${encodeURIComponent(name.split(/\s+/)[0] ?? name)}`)
  await expect(page.getByTestId("search-count")).toBeVisible()
  await expect(page.locator('a[href^="/p/"]').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)

  await page.goto(`${SHOP}/search?lang=en&q=zzqxjvk`)
  await expect(page.getByTestId("search-empty")).toBeVisible()
  await expect(page.locator("form").nth(1)).toBeVisible()
})
