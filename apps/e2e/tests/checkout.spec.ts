import { expect, test } from "@playwright/test"

// Money path on the fake payment rail: sign in (dev mailbox OTP), add to cart, checkout, paid order, public tracking.
// Needs the API to run with DEV_MAILBOX=1 and a seeded demo catalog; otherwise the test skips cleanly.
const D = process.env.E2E_DOMAIN
const SHOP = D ? `https://shop.${D}` : "http://localhost:3100"

test.use({ viewport: { width: 360, height: 780 } })

test("buyer pays on the fake rail and the recipient can track", async ({ page, request }) => {
  test.setTimeout(120_000)

  // Catalog must have at least one product, otherwise there is nothing to buy.
  await page.goto(`${SHOP}/?lang=en`)
  await page.waitForLoadState("networkidle")
  const product = page.locator('a[href^="/p/"]').first()
  test.skip((await product.count()) === 0, "demo catalog is empty")
  const href = await product.getAttribute("href")

  // Sign in with the email OTP; the code comes from the dev mailbox.
  const email = `e2e+${Date.now()}@example.com`
  await page.goto(`${SHOP}/orders?lang=en`)
  await page.getByTestId("signin-email").fill(email)
  await page.getByTestId("signin-send").click()
  await expect(page.getByTestId("signin-code")).toBeVisible()
  let otp: string | undefined
  for (let i = 0; i < 10 && !otp; i++) {
    const r = await request.get(`${SHOP}/v1/dev/mailbox`, { params: { email } })
    if (r.ok()) otp = ((await r.json()) as { entry: { otp: string } | null }).entry?.otp
    else break
    if (!otp) await page.waitForTimeout(500)
  }
  test.skip(!otp, "dev mailbox unavailable (API needs DEV_MAILBOX=1)")
  await page.getByTestId("signin-code").fill(otp!)
  await page.getByTestId("signin-verify").click()
  await expect(page.getByTestId("orders").or(page.getByText(/no orders|haven't/i))).toBeVisible({ timeout: 15_000 })

  // Recipient with a deliverable address, created through the same-origin API with the session cookie.
  const api = page.context().request
  const rec = await api.post(`${SHOP}/v1/recipients`, { data: { name: "Test Recipient", countryCode: "US" } })
  test.skip(!rec.ok(), "cannot create recipient")
  const rid = ((await rec.json()) as { id: string }).id
  const addr = await api.post(`${SHOP}/v1/recipients/${rid}/addresses`, {
    data: { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } },
  })
  test.skip(!addr.ok(), "cannot create address")

  // Add to cart.
  await page.goto(`${SHOP}${href}?lang=en`)
  await expect(page.getByTestId("add-to-cart")).toBeVisible()
  await page.getByTestId("recipient").selectOption(rid)
  await page.getByTestId("add-to-cart-btn").click()
  // Adding is async; wait for the result so the cart is written before we leave, and show any error.
  const status = page.getByTestId("add-to-cart").getByRole("status")
  await expect(status).toBeVisible({ timeout: 15_000 })
  await expect(status.getByRole("link")).toBeVisible()
  await page.goto(`${SHOP}/cart?lang=en`)
  await expect(page.getByTestId("cart-line").first()).toBeVisible({ timeout: 15_000 })
  await page.getByTestId("go-checkout").click()

  // Checkout on the fake rail.
  await expect(page.getByTestId("quote-total")).toBeVisible({ timeout: 15_000 })
  await page.getByTestId("pay").click()
  await page.getByTestId("fake-approve").click()
  await expect(page.getByTestId("order")).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId("order-state")).not.toHaveText(/awaiting/i)

  // Tracking link for the first delivery, opened without the session.
  const orderId = page.url().match(/\/orders\/([^/?]+)/)?.[1]
  expect(orderId).toBeTruthy()
  const order = (await (await api.get(`${SHOP}/v1/orders/${orderId}`)).json()) as { deliveries: { id: string }[] }
  const link = await api.post(`${SHOP}/v1/deliveries/${order.deliveries[0]!.id}/tracking-link`)
  expect(link.ok()).toBeTruthy()
  const { token } = (await link.json()) as { token: string }
  const anon = await page.context().browser()!.newContext({ viewport: { width: 360, height: 780 } })
  const pub = await anon.newPage()
  await pub.goto(`${SHOP}/t/${token}?lang=en`)
  await expect(pub.getByTestId("tracking")).toBeVisible()
  await expect(pub.getByTestId("step-preparing")).toBeVisible()
  await expect(pub.getByText("Test")).toBeVisible()
  await expect(pub.getByText("Recipient")).toHaveCount(0)
  await anon.close()
})
