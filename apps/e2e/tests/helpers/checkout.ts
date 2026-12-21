import { expect, type APIRequestContext, type Page } from "@playwright/test"

const D = process.env.E2E_DOMAIN
export const SHOP = D ? `https://shop.${D}` : "http://localhost:3100"
/** The dev mailbox is read from the API host directly: the shop proxy does not forward x-dev-mailbox-token. */
export const API = process.env.E2E_API_URL ?? (D ? `https://api.${D}` : "http://localhost:3000")

/** Buyer flow on the fake rail: sign in (dev mailbox OTP), add to cart, checkout, paid order. Returns a skip reason when the box cannot do it. */
export async function buyPaidOrder(page: Page, request: APIRequestContext): Promise<{ skip: string } | { orderId: string; api: APIRequestContext }> {
  const mailboxToken = process.env.E2E_DEV_MAILBOX_TOKEN
  if (!mailboxToken) return { skip: "E2E_DEV_MAILBOX_TOKEN not set" }
  // Catalog must have at least one product, otherwise there is nothing to buy.
  await page.goto(`${SHOP}/?lang=en`)
  await page.waitForLoadState("networkidle")
  const product = page.locator('a[href^="/p/"]').first()
  if ((await product.count()) === 0) return { skip: "demo catalog is empty" }
  const href = await product.getAttribute("href")

  // Sign in with the email OTP; the code comes from the dev mailbox.
  const email = `e2e+${Date.now()}@e2e.example.com`
  await page.goto(`${SHOP}/orders?lang=en`)
  await page.getByTestId("signin-email").fill(email)
  await page.getByTestId("signin-send").click()
  await expect(page.getByTestId("signin-code")).toBeVisible()
  let otp: string | undefined
  for (let i = 0; i < 10 && !otp; i++) {
    const r = await request.get(`${API}/v1/dev/mailbox`, { params: { email }, headers: { "x-dev-mailbox-token": mailboxToken } })
    if (r.ok()) otp = ((await r.json()) as { entry: { otp: string } | null }).entry?.otp
    else break
    if (!otp) await page.waitForTimeout(500)
  }
  if (!otp) return { skip: "dev mailbox unavailable (API needs DEV_MAILBOX=1)" }
  await page.getByTestId("signin-code").fill(otp!)
  await page.getByTestId("signin-verify").click()
  await expect(page.getByTestId("orders").or(page.getByText(/no orders|haven't/i))).toBeVisible({ timeout: 15_000 })

  // Recipient with a deliverable address, created through the same-origin API with the session cookie.
  const api = page.context().request
  const rec = await api.post(`${SHOP}/v1/recipients`, { data: { name: "Test Recipient", countryCode: "US" } })
  if (!rec.ok()) return { skip: "cannot create recipient" }
  const rid = ((await rec.json()) as { id: string }).id
  const addr = await api.post(`${SHOP}/v1/recipients/${rid}/addresses`, {
    data: { countryCode: "US", fields: { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" } },
  })
  if (!addr.ok()) return { skip: "cannot create address" }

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
  await acceptPoliciesAndPay(page)
  await page.getByTestId("fake-approve").click()
  await expect(page.getByTestId("order")).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId("order-state")).not.toHaveText(/awaiting/i)

  const orderId = page.url().match(/\/orders\/([^/?]+)/)?.[1]
  expect(orderId).toBeTruthy()
  return { orderId: orderId!, api }
}

/** Ticks any outstanding policy checkboxes at checkout, then pays. */
export async function acceptPoliciesAndPay(page: Page): Promise<void> {
  const boxes = page.getByTestId("policy-accept").locator('input[type="checkbox"]')
  for (const box of await boxes.all()) if (!(await box.isChecked())) await box.check()
  await expect(page.getByTestId("pay")).toBeEnabled({ timeout: 10_000 })
  await page.getByTestId("pay").click()
}
