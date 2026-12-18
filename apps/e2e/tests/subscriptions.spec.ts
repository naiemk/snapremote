import { test, expect } from "@playwright/test"
import { acceptPoliciesAndPay, buyPaidOrder, SHOP } from "./helpers/checkout.js"

const REQUIRE = process.env.E2E_REQUIRE === "1"
/** Skip, or fail when E2E_REQUIRE=1 (CI against a prepared box must not pass by skipping). */
function skipOrFail(cond: boolean, why: string) {
  if (!cond) return
  if (REQUIRE) throw new Error(`E2E_REQUIRE=1 but: ${why}`)
  test.skip(true, why)
}

// Recurring order: subscribe from the cart (360 px), then skip, pause, resume and cancel it in /account/subscriptions.
test("buyer subscribes from the cart and manages it", async ({ browser }) => {
  test.setTimeout(180_000)
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } })
  const page = await ctx.newPage()
  // Signs the buyer in and creates a recipient with an address; the paid order itself is not needed.
  const bought = await buyPaidOrder(page, ctx.request)
  skipOrFail("skip" in bought, "skip" in bought ? bought.skip : "")
  if ("skip" in bought) return

  const rid = ((await (await ctx.request.get(`${SHOP}/v1/recipients`)).json()) as { recipients?: { id: string }[] } | { id: string }[])
  const rec = Array.isArray(rid) ? rid[0] : rid.recipients?.[0]
  skipOrFail(!rec, "no recipient")
  if (!rec) return

  await page.goto(`${SHOP}/?lang=en`)
  await page.locator('a[href^="/p/"]').first().click()
  await expect(page.getByTestId("add-to-cart")).toBeVisible()
  await page.getByTestId("recipient").selectOption(rec.id)
  await page.getByTestId("add-to-cart-btn").click()
  await expect(page.getByTestId("add-to-cart").getByRole("status").getByRole("link")).toBeVisible({ timeout: 15_000 })
  await page.goto(`${SHOP}/cart?lang=en`)
  await expect(page.getByTestId("cart-line").first()).toBeVisible({ timeout: 15_000 })

  await page.getByTestId("subscribe-cadence").first().selectOption("weekly")
  // Any outstanding policies must be accepted before Subscribe enables.
  for (const box of await page.getByTestId("policy-accept").locator('input[type="checkbox"]').all()) if (!(await box.isChecked())) await box.check()
  await page.getByTestId("subscribe-btn").first().click()
  await expect(page.getByTestId("subscribe-done")).toBeVisible({ timeout: 15_000 })

  // The first cycle starts one cadence after the cart's own delivery date, so checking out the same cart adds exactly one order
  // on that date and the subscription does not also order for it.
  const ordersBefore = ((await (await ctx.request.get(`${SHOP}/v1/orders`)).json()) as { orders: { id: string }[] }).orders.length
  const cartDate = ((await (await ctx.request.get(`${SHOP}/v1/cart`)).json()) as { deliveries: { deliveryDate: string | null }[] }).deliveries[0]?.deliveryDate
  const nextDate = ((await (await ctx.request.get(`${SHOP}/v1/subscriptions`)).json()) as { subscriptions: { nextDate: string }[] }).subscriptions[0]?.nextDate
  expect(cartDate).toBeTruthy()
  expect(nextDate).not.toBe(cartDate)
  await page.goto(`${SHOP}/checkout?lang=en`)
  await expect(page.getByTestId("quote-total")).toBeVisible({ timeout: 15_000 })
  await acceptPoliciesAndPay(page)
  await page.getByTestId("fake-approve").click()
  await expect(page.getByTestId("order")).toBeVisible({ timeout: 20_000 })
  const list = ((await (await ctx.request.get(`${SHOP}/v1/orders`)).json()) as { orders: { id: string }[] }).orders
  expect(list.length).toBe(ordersBefore + 1)
  const dates: string[] = []
  for (const o of list) {
    const full = (await (await ctx.request.get(`${SHOP}/v1/orders/${o.id}`)).json()) as { deliveries: { deliveryDate: string }[] }
    dates.push(...full.deliveries.map((d) => d.deliveryDate))
  }
  expect(dates.filter((d) => d === nextDate)).toHaveLength(0)

  await page.goto(`${SHOP}/account/subscriptions?lang=en`)
  const sub = page.getByTestId("subscription").first()
  await expect(sub).toContainText("Active")
  await sub.getByTestId("sub-skip").click()
  await expect(sub.getByTestId("sub-pause")).toBeVisible()
  await sub.getByTestId("sub-pause").click()
  await expect(sub).toContainText("Paused")
  await sub.getByTestId("sub-resume").click()
  await expect(sub).toContainText("Active")
  await sub.getByTestId("sub-cancel").click()
  await expect(sub).toContainText("Cancelled")
})
