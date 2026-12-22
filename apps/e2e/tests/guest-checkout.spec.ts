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

  // Browsing starts no guest session; the first cart action does. Start it here to seed a recipient over the API.
  await page.goto(`${SHOP}${href}?lang=en`)
  await expect(page.getByTestId("add-to-cart")).toBeVisible()
  const api = page.context().request
  await api.post(`${SHOP}/v1/auth/sign-in/anonymous`, { data: {} })
  const rec = await api.post(`${SHOP}/v1/recipients`, { data: { name: "Guest Recipient", countryCode: "US" } })
  if (!rec.ok()) test.skip(true, "cannot create recipient as a guest")
  const rid = ((await rec.json()) as { id: string }).id
  const addr = await api.post(`${SHOP}/v1/recipients/${rid}/addresses`, {
    data: { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } },
  })
  if (!addr.ok()) test.skip(true, "cannot create address")

  await page.reload()
  await page.getByTestId("recipient").selectOption(rid)
  await page.getByTestId("add-to-cart-btn").click()
  const status = page.getByTestId("add-to-cart").getByRole("status")
  await expect(status.getByRole("link")).toBeVisible({ timeout: 15_000 })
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
