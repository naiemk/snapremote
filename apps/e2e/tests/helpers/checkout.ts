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

  const api = page.context().request

  // Add to cart (nothing is asked: no recipient, no address).
  await page.goto(`${SHOP}${href}?lang=en`)
  await expect(page.getByTestId("add-to-cart")).toBeVisible()
  await page.getByTestId("add-to-cart-btn").click()
  // Adding is async; wait for the result so the cart is written before we leave, and show any error.
  const status = page.getByTestId("add-to-cart").getByRole("status")
  await expect(status).toBeVisible({ timeout: 15_000 })
  await expect(status.getByRole("link")).toBeVisible()
  await page.goto(`${SHOP}/cart?lang=en`)
  await expect(page.getByTestId("cart-line").first()).toBeVisible({ timeout: 15_000 })

  // Checkout on the fake rail: details, address, slot, review.
  await walkCheckout(page, { name: "Test Buyer", email })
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

/**
 * Walks the checkout steps from the basket: your details, delivery address (the first saved one, or a new US address on the new-address page),
 * date and slot, then lands on the review (quote-total visible, Pay not yet clicked).
 */
export async function walkCheckout(page: Page, who: { name: string; email: string }): Promise<void> {
  // Start from the basket, or carry on if the caller already opened checkout.
  if (!new URL(page.url()).pathname.startsWith("/checkout")) await page.getByTestId("go-checkout").click()
  await expect(page.getByTestId("checkout")).toBeVisible({ timeout: 15_000 })
  // Signed-in buyers have no email field; count() does not wait, isEditable() would wait for it forever.
  const email = page.getByTestId("receipt-email")
  if ((await email.count()) > 0) await email.fill(who.email)
  await page.getByTestId("buyer-name").fill(who.name)
  await page.getByTestId("step-continue").click()

  await expect(page.getByTestId("checkout-delivery")).toBeVisible({ timeout: 15_000 })
  if ((await page.getByTestId("address-card").count()) === 0) {
    await page.getByTestId("address-add").click()
    await expect(page.getByTestId("address-new")).toBeVisible()
    await page.getByTestId("city-chip").first().click()
    await page.getByTestId("addr-recipient").fill("Test Recipient")
    await page.getByTestId("addr-phone").fill("+14155552671")
    await page.locator("#addr-street").fill("1 Main St")
    if (await page.locator("#addr-state").count()) await page.locator("#addr-state").selectOption("TX")
    if (await page.locator("#addr-zip").count()) await page.locator("#addr-zip").fill("78701")
    await page.getByTestId("address-save").click()
    await expect(page.getByTestId("checkout-delivery")).toBeVisible({ timeout: 15_000 })
  }
  await page.getByTestId("step-continue").click()

  await expect(page.getByTestId("checkout-slot")).toBeVisible({ timeout: 15_000 })
  // As soon as possible is the default: no date or window to pick.
  await expect(page.getByTestId("slot-asap")).toBeChecked({ timeout: 15_000 })
  await page.getByTestId("step-continue").click()
  await expect(page.getByTestId("quote-total")).toBeVisible({ timeout: 15_000 })
}
