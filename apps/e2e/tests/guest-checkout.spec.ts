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

  // Adding never asks for anything: no recipient or address sheet, just the "added" status (a guest session starts silently).
  await page.goto(`${SHOP}${href}?lang=en`)
  await expect(page.getByTestId("add-to-cart")).toBeVisible()
  await page.getByTestId("add-to-cart-btn").click()
  await expect(page.getByTestId("add-to-cart").getByRole("status").getByRole("link")).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId("new-recipient")).toHaveCount(0)
  expect(new URL(page.url()).pathname).toBe(new URL(href!, SHOP).pathname)
  await page.goto(`${SHOP}/cart?lang=en`)

  // Step 1: details (a guest needs a name and a receipt email before Continue).
  await page.getByTestId("go-checkout").click()
  await expect(page.getByTestId("guest-box")).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId("step-continue")).toBeDisabled()
  await page.getByTestId("buyer-name").fill("Guest Buyer")
  await page.getByTestId("receipt-email").fill(`guest+${Date.now()}@e2e.example.com`)
  await page.getByTestId("step-continue").click()

  // Step 2: the address is asked here, on its own page (country = the shop country, popular city chips).
  await expect(page.getByTestId("checkout-delivery")).toBeVisible({ timeout: 15_000 })
  await page.getByTestId("address-add").click()
  await expect(page.getByTestId("address-new")).toBeVisible()
  await expect(page.getByTestId("address-country")).toBeVisible()
  await page.getByTestId("city-chip").first().click()
  await page.getByTestId("addr-recipient").fill("Guest Recipient")
  await page.getByTestId("addr-phone").fill("+14155552671")
  await page.locator("#addr-street").fill("1 Main St")
  if (await page.locator("#addr-state").count()) await page.locator("#addr-state").selectOption("TX")
  if (await page.locator("#addr-zip").count()) await page.locator("#addr-zip").fill("78701")
  await page.getByTestId("address-save").click()
  await expect(page.getByTestId("address-card")).toHaveCount(1, { timeout: 15_000 })
  await page.getByTestId("step-continue").click()

  // Step 3: date and slot. Step 4: review with the totals, then Pay.
  await expect(page.getByTestId("delivery-date")).toBeVisible({ timeout: 15_000 })
  await page.getByTestId("step-continue").click()
  await expect(page.getByTestId("quote-total")).toBeVisible({ timeout: 15_000 })
  await acceptPoliciesAndPay(page)
  const approve = page.getByTestId("fake-approve")
  if (!(await approve.isVisible({ timeout: 10_000 }).catch(() => false))) test.skip(true, "fake rail not enabled for guests on this box")
  await approve.click()
  await expect(page.getByTestId("order")).toBeVisible({ timeout: 20_000 })

  await page.goto(`${SHOP}/orders?lang=en`)
  await expect(page.getByTestId("guest-banner")).toBeVisible({ timeout: 15_000 })
})
