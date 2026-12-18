import { expect, test } from "@playwright/test"
import { SHOP } from "./helpers/checkout.js"

// Shop search at 360 px: finds a seeded product, and shows the request form when nothing matches.
test.use({ viewport: { width: 360, height: 780 } })

test("search finds a seeded product and handles zero results", async ({ page }) => {
  await page.goto(`${SHOP}/?lang=en`)
  const first = page.locator('a[href^="/p/"]').first()
  if ((await first.count()) === 0) test.skip(true, "no seeded catalog on this host")
  // Read the name, not the card's "no photo" placeholder.
  const name = ((await first.getByTestId("product-name").innerText()) ?? "").trim()
  test.skip(!name, "no product name to search for")

  const word = name.split(/\s+/).find((w) => /[A-Za-z]{4}/.test(w)) ?? name
  await page.goto(`${SHOP}/search?lang=en&q=${encodeURIComponent(word)}`)
  await expect(page.getByTestId("search-count")).toBeVisible()
  await expect(page.locator('a[href^="/p/"]').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)

  await page.goto(`${SHOP}/search?lang=en&q=zzqxjvk`)
  await expect(page.getByTestId("search-empty")).toBeVisible()
  await expect(page.locator("form").nth(1)).toBeVisible()
})
