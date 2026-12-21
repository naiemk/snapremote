import { expect, test, type APIRequestContext } from "@playwright/test"
import { SHOP, buyPaidOrder } from "./helpers/checkout.js"

// Money path on the fake payment rail: sign in (dev mailbox OTP), add to cart, checkout, paid order, public tracking.
// Needs E2E_DEV_MAILBOX_TOKEN (= the API's DEV_MAILBOX_TOKEN), the API with DEV_MAILBOX=1, FAKE_RAILS=allowlist with FAKE_RAIL_EMAILS=*@e2e.example.com, and a seeded demo catalog; otherwise the test skips cleanly.

test.use({ viewport: { width: 360, height: 780 } })

test("buyer pays on the fake rail and the recipient can track", async ({ page, request }) => {
  test.setTimeout(120_000)

  const bought = await buyPaidOrder(page, request)
  if ("skip" in bought) test.skip(true, bought.skip)
  const { orderId, api } = bought as { orderId: string; api: APIRequestContext }

  // Tracking link for the first delivery, opened without the session.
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
