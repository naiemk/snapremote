import { test, expect, type Page } from "@playwright/test"
import { email, ops, opsState, password, secret } from "./helpers/staff.js"

test.use({ storageState: opsState })



const REQUIRE = process.env.E2E_REQUIRE === "1"
/** Skip, or fail when E2E_REQUIRE=1 (CI against a prepared box must not pass by skipping). */
function skipOrFail(cond: boolean, why: string) {
  if (!cond) return
  if (REQUIRE) throw new Error(`E2E_REQUIRE=1 but: ${why}`)
  test.skip(true, why)
}

// Alerts inbox: the page loads for ops; when an alert exists it can be acknowledged. Skips when there is no data.
test("ops alerts inbox lists alerts and acknowledges one", async ({ page }) => {
  test.setTimeout(120_000)
  skipOrFail(!email || !password || !secret, "E2E_STAFF_* not set")
  await page.goto(`${ops}/ops/alerts`)
  await expect(page.getByRole("heading").first()).toBeVisible()
  await page.getByTestId("alerts-empty").or(page.getByTestId("alert-row").first()).waitFor()
  const rows = page.getByTestId("alert-row")
  if ((await rows.count()) === 0) {
    skipOrFail(false, "no alerts on this box")
    test.skip(true, "no alerts on this box")
    return
  }
  const row = rows.first()
  const ack = row.getByRole("button").first()
  await expect(ack).toBeVisible()
  await ack.click()
  // The action reports inline on the row; the page-level role=alert is Next's route announcer, so don't count it.
  await expect(row.getByRole("status")).toBeVisible()
})
