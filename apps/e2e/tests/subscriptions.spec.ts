import { test, expect } from "@playwright/test"
import { buyPaidOrder, SHOP } from "./helpers/checkout.js"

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
  await page.getByTestId("subscribe-btn").first().click()
  await expect(page.getByTestId("subscribe-done")).toBeVisible({ timeout: 15_000 })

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
