import { test, expect, type Page } from "@playwright/test"
import { buyPaidOrder, SHOP } from "./helpers/checkout.js"
import { email, ops, opsState, password, secret } from "./helpers/staff.js"

test.use({ storageState: opsState })



const REQUIRE = process.env.E2E_REQUIRE === "1"
/** Skip, or fail when E2E_REQUIRE=1 (CI against a prepared box must not pass by skipping). */
function skipOrFail(cond: boolean, why: string) {
  if (!cond) return
  if (REQUIRE) throw new Error(`E2E_REQUIRE=1 but: ${why}`)
  test.skip(true, why)
}

// Support inbox: a buyer reports a problem on a delivery (360 px), an operator replies and resolves it with a credit.
// The credit is a refund through the payments service (needs care:refund; ops is capped, admin is not).
test("buyer reports a problem and ops resolves it with a credit", async ({ page, browser }) => {
  test.setTimeout(180_000)
  skipOrFail(!email || !password || !secret, "E2E_STAFF_* not set")
  const buyer = await browser.newContext({ viewport: { width: 360, height: 780 } })
  const bp = await buyer.newPage()
  const bought = await buyPaidOrder(bp, buyer.request)
  skipOrFail("skip" in bought, "skip" in bought ? bought.skip : "")
  if ("skip" in bought) return

  await bp.goto(`${SHOP}/orders/${bought.orderId}`)
  await bp.getByTestId("report-problem").first().click()
  await bp.getByTestId("report-category").selectOption("damaged")
  const text = `e2e damaged ${Date.now()}`
  await bp.getByTestId("report-message").fill(text)
  await bp.getByTestId("report-submit").click()
  await expect(bp.getByTestId("issue-thread")).toContainText(text, { timeout: 20_000 })
  await expect(bp.getByTestId("issue-thread")).toContainText("Open")
  const issueId = new URL(bp.url()).searchParams.get("issue")!

  await page.goto(`${ops}/ops/care/${issueId}`)
  skipOrFail(/forbidden/.test(page.url()), "staff account lacks care:read")
  if (/forbidden/.test(page.url())) return
  await expect(page.getByText(text)).toBeVisible()
  const resolve = page.locator("form").filter({ has: page.locator('select[name="resolution"]') })
  skipOrFail((await resolve.count()) === 0, "staff account lacks care:refund")
  if ((await resolve.count()) === 0) return
  page.on("dialog", (d) => d.accept())
  await resolve.locator('input[name="amount"]').fill("1.00")
  await resolve.locator('input[name="note"]').fill("e2e credit")
  await resolve.locator('textarea[name="buyerMessage"]').fill("We have credited you.")
  await resolve.locator('button[type="submit"]').click()
  await expect(page.getByText("We have credited you.")).toBeVisible({ timeout: 20_000 })

  await bp.reload()
  await expect(bp.getByTestId("issue-thread")).toContainText("Resolved", { timeout: 20_000 })
  await expect(bp.getByTestId("issue-thread")).toContainText("We have credited you.")
  await buyer.close()
})
