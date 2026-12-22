import { expect, test } from "@playwright/test"
import { SHOP, acceptPoliciesAndPay } from "./helpers/checkout.js"

// Guest checkout: no sign-in, a receipt email at checkout, a paid order on the fake rail. Skips cleanly when the box has no catalog or no fake rail for guests.

test.use({ viewport: { width: 360, height: 780 } })

test("a guest buys without an account and sees the create-account banner", async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto(`${SHOP}/?lang=en`)
  await page.waitForLoadState("networkidle")
  const product = page.locator('a[href^="/p/"]').first()
  if ((await product.count()) === 0) test.skip(true, "demo catalog is empty")
  const href = await product.getAttribute("href")

  // A fresh guest has no recipient: the add button opens a bottom sheet that creates one, then adds the item (no navigation).
  await page.goto(`${SHOP}${href}?lang=en`)
  await expect(page.getByTestId("add-to-cart")).toBeVisible()
  await page.getByTestId("add-to-cart-btn").click()
  const sheet = page.getByTestId("new-recipient")
  await expect(sheet).toBeVisible({ timeout: 15_000 })
  await sheet.getByTestId("nr-name").fill("Guest Recipient")
  await sheet.locator("#addr-street").fill("1 Main St")
  await sheet.locator("#addr-city").fill("Austin")
  await sheet.locator("#addr-state").selectOption("TX")
  await sheet.locator("#addr-zip").fill("78701")
  await sheet.getByTestId("nr-save").click()
  await expect(page.getByTestId("add-to-cart").getByRole("status").getByRole("link")).toBeVisible({ timeout: 20_000 })
  expect(new URL(page.url()).pathname).toBe(new URL(href!, SHOP).pathname)
  await page.goto(`${SHOP}/cart?lang=en`)
  await page.getByTestId("go-checkout").click()
  await expect(page.getByTestId("quote-total")).toBeVisible({ timeout: 15_000 })

  // Receipt email is required for guests.
  await expect(page.getByTestId("guest-box")).toBeVisible()
  await expect(page.getByTestId("pay")).toBeDisabled()
  await page.getByTestId("buyer-name").fill("Guest Buyer")
  await page.getByTestId("receipt-email").fill(`guest+${Date.now()}@e2e.example.com`)
  await acceptPoliciesAndPay(page)
  const approve = page.getByTestId("fake-approve")
  if (!(await approve.isVisible({ timeout: 10_000 }).catch(() => false))) test.skip(true, "fake rail not enabled for guests on this box")
  await approve.click()
  await expect(page.getByTestId("order")).toBeVisible({ timeout: 20_000 })

  await page.goto(`${SHOP}/orders?lang=en`)
  await expect(page.getByTestId("guest-banner")).toBeVisible({ timeout: 15_000 })
})
